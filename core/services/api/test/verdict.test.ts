/**
 * The verdict path and the recount: a complete round gets one stored verdict, the public routes
 * serve it, and recomputing from the published recompute data gives the same bytes.
 * Runs only when DATABASE_URL is set.
 */
import { RoundCardResponse, VerdictListResponse, VerdictResponse } from '@poppy/contract';
import { recomputeRatingVerdict } from '@poppy/engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/deps.ts';
import { storeVerdictForRound } from '../src/verdict-job.ts';
import { HAS_DB, addFixtureRuns, call, countRows, makeWorld, seeded, voteWholeSeat, type TestWorld } from './helpers.ts';

describe.skipIf(!HAS_DB)('verdict path and recount', () => {
  let world: TestWorld;

  beforeAll(() => {
    world = makeWorld();
  });

  afterAll(async () => {
    await world.close();
  });

  it('stores nothing before the round is complete, then one verdict that recounts to the same bytes', async () => {
    const round = await seeded(world);
    await addFixtureRuns(world, round);
    const [first, second] = round.invitationCodes as [string, string];

    await voteWholeSeat(world, round.roundId, first, ['left', 'tie']);
    const early = await storeVerdictForRound(world.deps, round.roundId, world.clock.now);
    expect(early).toEqual({ status: 'not-complete', roundStatus: 'open' });
    expect(await countRows(world, 'verdicts', round.roundId)).toBe(0);
    expect(await countRows(world, 'ballot_reveals', round.roundId)).toBe(0);

    await voteWholeSeat(world, round.roundId, second, ['right', 'left']);
    const card = RoundCardResponse.parse((await call(world, 'GET', `/v1/rounds/${round.roundId}`)).body);
    expect(card.state).toBe('complete');

    const stored = await storeVerdictForRound(world.deps, round.roundId, world.clock.now);
    expect(stored.status).toBe('stored');
    expect(await countRows(world, 'ballot_reveals', round.roundId)).toBe(4);
    expect(await countRows(world, 'evaluations', round.roundId)).toBe(1);

    const again = await storeVerdictForRound(world.deps, round.roundId, world.clock.now);
    expect(again).toEqual({ status: 'already-stored', verdictHash: (stored as { verdictHash: string }).verdictHash });

    const verdict = await call(world, 'GET', `/v1/rounds/${round.roundId}/verdict`);
    expect(verdict.status).toBe(200);
    const body = VerdictResponse.parse(verdict.body);
    expect(body.recompute.records).toHaveLength(4);
    expect(body.recompute.seedCommitment).toBe(sha256Hex(body.recompute.seed));
    // The public verdict never names a pair, a ballot token, a seat or a side.
    expect(JSON.stringify(body)).not.toMatch(/pairId|ballotToken|seatId|"left"|"right"/);

    const recount = recomputeRatingVerdict({ ...body.recompute, hash: sha256Hex });
    expect(recount.ok).toBe(true);
    if (recount.ok) {
      expect(new TextDecoder().decode(recount.value)).toBe(body.ratingVerdictText);
    }

    let cursor: string | null = null;
    const listed: string[] = [];
    do {
      const page = await call(world, 'GET', `/v1/verdicts?limit=100${cursor === null ? '' : `&cursor=${cursor}`}`);
      const parsed = VerdictListResponse.parse(page.body);
      listed.push(...parsed.items.map((item) => item.roundId));
      cursor = parsed.nextCursor;
    } while (cursor !== null);
    expect(listed).toContain(round.roundId);
  });
});
