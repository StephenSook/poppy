/**
 * Seeding a retired practice set and judge invitations, against a migrated database. The database
 * tests run only when TEST_DATABASE_URL is set, like the other API tests. The input validation
 * tests are pure and always run.
 *
 * Every task body below is a synthetic test fixture, labelled 'TEST FIXTURE, not a real task'. None
 * is a real or sealed task.
 *
 * **Validates: Requirements 9.1, 9.2, 9.3, 9.5, 11.7**
 */
import { randomUUID } from 'node:crypto';
import { isRetired } from '@poppy/engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/deps.ts';
import { SeedInputError, seedPracticeForRound, seedRound } from '../src/seed.ts';
import { call, HAS_DB, makeWorld, seedInput, type TestWorld } from './helpers.ts';

const FIXTURE_LABEL = 'TEST FIXTURE, not a real task';

function fixtureBodies(count: number): string[] {
  const tag = randomUUID();
  return Array.from({ length: count }, (_, index) => `${FIXTURE_LABEL} (${tag}, body ${index + 1})`);
}

describe('seed input validation', () => {
  let world: TestWorld;

  beforeAll(() => {
    // The pool connects lazily, and validation throws before any query.
    world = makeWorld();
  });

  afterAll(async () => {
    await world.close();
  });

  it('rejects judgeCodeCount above 0 without judgeCodeExpiresAt', async () => {
    const input = seedInput(world.clock.now, { judgeCodeCount: 2 });
    await expect(seedRound(world.deps, input)).rejects.toBeInstanceOf(SeedInputError);
    await expect(seedRound(world.deps, input)).rejects.toThrow(/judgeCodeExpiresAt/);
  });
});

describe.skipIf(!HAS_DB)('seeding a practice set and judge invitations', () => {
  let world: TestWorld;

  beforeAll(() => {
    world = makeWorld();
  });

  afterAll(async () => {
    await world.close();
  });

  const expiry = () => world.clock.now + 24 * 3600 * 1000;

  async function practiceSets(arenaKind: string) {
    const result = await world.deps.pool.query<{ id: string; retired_at: unknown }>(
      `SELECT id, retired_at FROM task_sets WHERE arena_kind = $1 AND class = 'practice'`,
      [arenaKind],
    );
    return result.rows;
  }

  async function judgeRows(roundId: string) {
    const result = await world.deps.pool.query<{ code_hash: string }>(
      'SELECT code_hash FROM judge_invitations WHERE round_id = $1',
      [roundId],
    );
    return result.rows;
  }

  async function ballotCount(roundId: string): Promise<number> {
    const result = await world.deps.pool.query<{ n: string }>(
      'SELECT COUNT(*)::text AS n FROM ballots WHERE round_id = $1',
      [roundId],
    );
    return Number(result.rows[0]?.n ?? '0');
  }

  it('creates one retired practice set whose bodies verify with isRetired', async () => {
    const bodies = fixtureBodies(3);
    const input = seedInput(world.clock.now, { practiceTaskBodies: bodies });
    await seedRound(world.deps, input);

    const sets = await practiceSets(input.arena.kind);
    expect(sets).toHaveLength(1);
    const set = sets[0] as { id: string; retired_at: unknown };
    expect(set.retired_at).not.toBeNull();

    const tasks = await world.deps.pool.query<{ id: string; commitment: string }>(
      'SELECT id, commitment FROM tasks WHERE task_set_id = $1',
      [set.id],
    );
    const stored = await world.deps.pool.query<{ task_id: string; body: string }>(
      'SELECT task_id, body FROM sealed.task_bodies WHERE task_set_id = $1',
      [set.id],
    );
    expect(tasks.rows).toHaveLength(bodies.length);
    expect(stored.rows).toHaveLength(bodies.length);
    expect(stored.rows.map((r) => r.body).sort()).toEqual([...bodies].sort());
    for (const row of stored.rows) {
      expect(row.body.startsWith(FIXTURE_LABEL)).toBe(true);
    }

    const retirable = {
      id: set.id,
      commitments: tasks.rows.map((t) => ({ taskId: t.id, commitment: t.commitment })),
      retirement: { taskSetId: set.id, revealed: stored.rows.map((r) => ({ taskId: r.task_id, body: r.body })) },
    };
    expect(isRetired(retirable, sha256Hex)).toBe(true);
  });

  it('seedPracticeForRound adds a practice set and judge codes to an existing round, and no round or seat', async () => {
    const input = seedInput(world.clock.now);
    const seeded = await seedRound(world.deps, input);
    const counts = async () => {
      const r = await world.deps.pool.query<{ rounds: string; seats: string }>(
        `SELECT (SELECT COUNT(*) FROM rounds r JOIN arenas a ON a.id = r.arena_id WHERE a.arena_kind = $1)::text AS rounds,
                (SELECT COUNT(*) FROM seats WHERE round_id = $2)::text AS seats`,
        [input.arena.kind, seeded.roundId],
      );
      return r.rows[0];
    };
    const before = await counts();

    const bodies = fixtureBodies(2);
    const codes = await seedPracticeForRound(world.deps, {
      arenaKind: input.arena.kind,
      roundId: seeded.roundId,
      practiceTaskBodies: bodies,
      judgeCodeCount: 2,
      judgeCodeExpiresAt: expiry(),
    });

    expect(codes).toHaveLength(2);
    expect((await judgeRows(seeded.roundId)).map((r) => r.code_hash).sort()).toEqual(codes.map((c) => sha256Hex(c)).sort());
    const sets = await practiceSets(input.arena.kind);
    expect(sets).toHaveLength(1);
    expect((sets[0] as { retired_at: unknown }).retired_at).not.toBeNull();
    expect(await counts()).toEqual(before);
    expect(await ballotCount(seeded.roundId)).toBe(0);

    await expect(
      seedPracticeForRound(world.deps, {
        arenaKind: 'not-this-arena',
        roundId: seeded.roundId,
        practiceTaskBodies: bodies,
        judgeCodeCount: 1,
        judgeCodeExpiresAt: expiry(),
      }),
    ).rejects.toBeInstanceOf(SeedInputError);
  });

  it('creates N judge invitations that store only hashes of the returned codes', async () => {
    const count = 3;
    const input = seedInput(world.clock.now, { judgeCodeCount: count, judgeCodeExpiresAt: expiry() });
    const result = await seedRound(world.deps, input);

    expect(result.judgeInvitationCodes).toHaveLength(count);
    expect(new Set(result.judgeInvitationCodes).size).toBe(count);
    const rows = await judgeRows(result.roundId);
    expect(rows).toHaveLength(count);
    expect(rows.map((r) => r.code_hash).sort()).toEqual(result.judgeInvitationCodes.map((c) => sha256Hex(c)).sort());

    // No raw code appears in any text-like column of any table.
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
      for (const code of result.judgeInvitationCodes) {
        const found = await world.deps.pool.query<{ n: string }>(
          `SELECT COUNT(*)::text AS n FROM ${quote(column.table_schema)}.${quote(column.table_name)}
            WHERE position($1 in ${quote(column.column_name)}::text) > 0`,
          [code],
        );
        expect(
          Number(found.rows[0]?.n),
          `raw judge code found in ${column.table_schema}.${column.table_name}.${column.column_name}`,
        ).toBe(0);
      }
    }
  });

  it('creates no judge invitations when judgeCodeCount is not given', async () => {
    const result = await seedRound(world.deps, seedInput(world.clock.now));
    expect(result.judgeInvitationCodes).toEqual([]);
    expect(await judgeRows(result.roundId)).toHaveLength(0);
  });

  it('creates zero ballots rows when seeding practice and judge data', async () => {
    const input = seedInput(world.clock.now, {
      practiceTaskBodies: fixtureBodies(2),
      judgeCodeCount: 2,
      judgeCodeExpiresAt: expiry(),
    });
    const result = await seedRound(world.deps, input);
    expect(await ballotCount(result.roundId)).toBe(0);

    const all = await world.deps.pool.query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM ballots b JOIN rounds r ON r.id = b.round_id WHERE r.arena_id = $1`,
      [result.arenaId],
    );
    expect(Number(all.rows[0]?.n)).toBe(0);
  });

  it('adds no second practice set on a second run with the same input', async () => {
    const input = seedInput(world.clock.now, { practiceTaskBodies: fixtureBodies(2) });
    await seedRound(world.deps, input);
    const before = await practiceSets(input.arena.kind);
    expect(before).toHaveLength(1);
    const setId = (before[0] as { id: string }).id;

    await seedRound(world.deps, input);
    const after = await practiceSets(input.arena.kind);
    expect(after).toHaveLength(1);
    expect((after[0] as { id: string }).id).toBe(setId);

    const tasks = await world.deps.pool.query<{ n: string }>('SELECT COUNT(*)::text AS n FROM tasks WHERE task_set_id = $1', [
      setId,
    ]);
    expect(Number(tasks.rows[0]?.n)).toBe(2);
  });

  it('redeems a seeded judge code through V1 to role judge', async () => {
    const input = seedInput(world.clock.now, { judgeCodeCount: 1, judgeCodeExpiresAt: expiry() });
    const result = await seedRound(world.deps, input);
    const code = result.judgeInvitationCodes[0] as string;

    const response = await call(world, 'POST', '/v1/invitations/redeem', { body: { invitationCode: code } });
    expect(response.status).toBe(200);
    expect(response.body['role']).toBe('judge');
    expect(typeof response.body['sessionToken']).toBe('string');
  });
});
