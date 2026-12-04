/**
 * Judge redemption through POST /v1/invitations/redeem, against a migrated database. Runs only
 * when TEST_DATABASE_URL is set, like the other API tests.
 *
 * Covers: the voter redemption regression, the judge redemption binding the invitation's round,
 * token_hash = sha256(token) with the raw token stored nowhere, the not-found on a second
 * redemption, and a concurrent double redemption creating exactly one session.
 *
 * **Validates: Requirements 1.1, 1.2, 1.3, 1.5, 1.6**
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/deps.ts';
import { call, HAS_DB, makeWorld, seeded, type TestWorld } from './helpers.ts';

describe.skipIf(!HAS_DB)('judge redemption', () => {
  let world: TestWorld;

  beforeAll(() => {
    world = makeWorld();
  });

  afterAll(async () => {
    await world.close();
  });

  async function newAccountLink(): Promise<string> {
    const id = randomUUID();
    await world.deps.pool.query('INSERT INTO account_links (id, cognito_sub, created_at) VALUES ($1, $2, $3)', [
      id,
      `test-judge-${id}`,
      new Date(world.clock.now).toISOString(),
    ]);
    return id;
  }

  async function newJudgeInvitation(roundId: string): Promise<{ code: string; accountLinkId: string }> {
    const accountLinkId = await newAccountLink();
    const code = randomBytes(16).toString('base64url');
    await world.deps.pool.query(
      `INSERT INTO judge_invitations (id, code_hash, round_id, account_link_id, redeemed_at, created_at, expires_at)
       VALUES ($1, $2, $3, $4, NULL, $5, $6)`,
      [
        randomUUID(),
        sha256Hex(code),
        roundId,
        accountLinkId,
        new Date(world.clock.now - 3600 * 1000).toISOString(),
        new Date(world.clock.now + 3600 * 1000).toISOString(),
      ],
    );
    return { code, accountLinkId };
  }

  const redeem = (invitationCode: string) =>
    call(world, 'POST', '/v1/invitations/redeem', { body: { invitationCode } });

  it('still redeems a voter invitation with role voter', async () => {
    const round = await seeded(world);
    const code = round.invitationCodes[0] as string;
    const response = await redeem(code);
    expect(response.status).toBe(200);
    expect(response.body['role']).toBe('voter');
    expect(typeof response.body['sessionToken']).toBe('string');
  });

  it('binds the invitation round and returns role judge', async () => {
    await seeded(world);
    const target = await seeded(world);
    const { code, accountLinkId } = await newJudgeInvitation(target.roundId);

    const response = await redeem(code);
    expect(response.status).toBe(200);
    expect(response.body['role']).toBe('judge');

    const token = String(response.body['sessionToken']);
    const sessions = await world.deps.pool.query<{ round_id: string; account_link_id: string }>(
      'SELECT round_id, account_link_id FROM judge_sessions WHERE token_hash = $1',
      [sha256Hex(token)],
    );
    expect(sessions.rows).toHaveLength(1);
    expect(sessions.rows[0]?.round_id).toBe(target.roundId);
    expect(sessions.rows[0]?.account_link_id).toBe(accountLinkId);
  });

  it('stores sha256(token) as token_hash and the raw token nowhere', async () => {
    const round = await seeded(world);
    const { code } = await newJudgeInvitation(round.roundId);
    const response = await redeem(code);
    expect(response.status).toBe(200);
    const token = String(response.body['sessionToken']);

    const hashed = await world.deps.pool.query<{ token_hash: string }>(
      'SELECT token_hash FROM judge_sessions WHERE token_hash = $1',
      [sha256Hex(token)],
    );
    expect(hashed.rows).toHaveLength(1);
    expect(hashed.rows[0]?.token_hash).toBe(sha256Hex(token));

    // Scan every text-like column of every user table for the raw token.
    const columns = await world.deps.pool.query<{ table_schema: string; table_name: string; column_name: string }>(
      `SELECT c.table_schema, c.table_name, c.column_name
         FROM information_schema.columns c
         JOIN information_schema.tables t
           ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
        WHERE c.table_schema NOT IN ('pg_catalog', 'information_schema')
          AND c.data_type IN ('text', 'character varying', 'character', 'json', 'jsonb', 'bytea')`,
    );
    expect(columns.rows.length).toBeGreaterThan(0);
    const quote = (name: string): string => `"${name.replaceAll('"', '""')}"`;
    for (const column of columns.rows) {
      const found = await world.deps.pool.query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM ${quote(column.table_schema)}.${quote(column.table_name)}
          WHERE position($1 in ${quote(column.column_name)}::text) > 0`,
        [token],
      );
      expect(
        Number(found.rows[0]?.n),
        `raw token found in ${column.table_schema}.${column.table_name}.${column.column_name}`,
      ).toBe(0);
    }
  });

  it('returns not-found on a second redemption of the same judge code', async () => {
    const round = await seeded(world);
    const { code } = await newJudgeInvitation(round.roundId);
    const first = await redeem(code);
    expect(first.status).toBe(200);

    const second = await redeem(code);
    expect(second.status).toBe(404);
    expect(second.headers.get('content-type')).toMatch(/^application\/problem\+json/);
    expect(second.body['sessionToken']).toBeUndefined();

    const sessions = await world.deps.pool.query<{ n: string }>(
      'SELECT COUNT(*)::text AS n FROM judge_sessions WHERE round_id = $1',
      [round.roundId],
    );
    expect(Number(sessions.rows[0]?.n)).toBe(1);
  });

  it('creates exactly one session when one judge code is redeemed concurrently', async () => {
    const round = await seeded(world);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const { code, accountLinkId } = await newJudgeInvitation(round.roundId);
      const [a, b] = await Promise.all([redeem(code), redeem(code)]);
      const statuses = [a.status, b.status].sort();
      expect(statuses, `attempt ${attempt}`).toEqual([200, 404]);

      const sessions = await world.deps.pool.query<{ n: string }>(
        'SELECT COUNT(*)::text AS n FROM judge_sessions WHERE account_link_id = $1',
        [accountLinkId],
      );
      expect(Number(sessions.rows[0]?.n), `attempt ${attempt}`).toBe(1);
    }
  });
});
