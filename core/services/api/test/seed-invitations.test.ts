/**
 * Spare voter invitations. The input validation tests are pure and always run. The database tests
 * run only when TEST_DATABASE_URL is set, like the other API tests.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/deps.ts';
import { MAX_SPARE_VOTER_INVITATIONS, SeedInputError, seedRound, seedVoterInvitations } from '../src/seed.ts';
import { call, HAS_DB, makeWorld, seedInput, type TestWorld } from './helpers.ts';

describe('spare voter invitation input', () => {
  let world: TestWorld;

  beforeAll(() => {
    // The pool connects lazily, and validation throws before any query.
    world = makeWorld();
  });

  afterAll(async () => {
    await world.close();
  });

  it.each([0, -1, 1.5, MAX_SPARE_VOTER_INVITATIONS + 1, Number.NaN])('rejects a count of %s', async (count) => {
    await expect(seedVoterInvitations(world.deps, count)).rejects.toBeInstanceOf(SeedInputError);
  });
});

describe.skipIf(!HAS_DB)('seeding spare voter invitations', () => {
  let world: TestWorld;

  beforeAll(() => {
    world = makeWorld();
  });

  afterAll(async () => {
    await world.close();
  });

  async function countRows(table: 'rounds' | 'seats' | 'ballots'): Promise<number> {
    const result = await world.deps.pool.query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM ${table}`);
    return Number(result.rows[0]?.n ?? '0');
  }

  it('stores only code hashes, one participant each, and makes no round, seat or ballot', async () => {
    const before = { rounds: await countRows('rounds'), seats: await countRows('seats'), ballots: await countRows('ballots') };
    const codes = await seedVoterInvitations(world.deps, 3);

    expect(codes).toHaveLength(3);
    expect(new Set(codes).size).toBe(3);
    const stored = await world.deps.pool.query<{ code_hash: string; participant_id: string }>(
      'SELECT code_hash, participant_id FROM invitations WHERE code_hash = ANY($1::text[])',
      [codes.map((c) => sha256Hex(c))],
    );
    expect(stored.rows).toHaveLength(3);
    expect(new Set(stored.rows.map((r) => r.participant_id)).size).toBe(3);
    const raw = await world.deps.pool.query('SELECT 1 FROM invitations WHERE code_hash = ANY($1::text[])', [codes]);
    expect(raw.rows).toHaveLength(0);
    expect({ rounds: await countRows('rounds'), seats: await countRows('seats'), ballots: await countRows('ballots') }).toEqual(before);
  });

  it('redeems once as a voter, and the voter can claim a seat in a seeded round', async () => {
    const seeded = await seedRound(world.deps, seedInput(world.clock.now));
    const [code] = await seedVoterInvitations(world.deps, 1);

    const redeemed = await call(world, 'POST', '/v1/invitations/redeem', { body: { invitationCode: code } });
    expect(redeemed.status).toBe(200);
    expect(redeemed.body['role']).toBe('voter');
    const token = String(redeemed.body['sessionToken']);

    const claimed = await call(world, 'POST', `/v1/rounds/${seeded.roundId}/seat`, {
      token,
      headers: { 'idempotency-key': `claim-${token.slice(0, 8)}` },
    });
    expect(claimed.status).toBe(200);

    const again = await call(world, 'POST', '/v1/invitations/redeem', { body: { invitationCode: code } });
    expect(again.status).not.toBe(200);
  });
});
