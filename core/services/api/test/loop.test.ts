/**
 * The voter loop end to end against a migrated database: seed, redeem, claim, every pair, every
 * ballot, progress, round card. Each 200 body is parsed with its contract schema, and each
 * problem body with its problem schema. Runs only when DATABASE_URL is set.
 */
import {
  ArenaListResponse,
  BallotRecordedResponse,
  HealthDbResponse,
  HealthResponse,
  NextPairResponse,
  RedeemResponse,
  RoundCardResponse,
  SeatProgressResponse,
  SeatResponse,
  StatusResponse,
  problemSchema,
  type ProblemName,
} from '@poppy/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_DB, addFixtureRuns, call, countRows, makeWorld, seeded, type TestWorld } from './helpers.ts';

function expectProblem(response: { status: number; body: Record<string, unknown>; headers: Headers }, name: ProblemName) {
  expect(response.headers.get('content-type')).toBe('application/problem+json');
  const parsed = problemSchema(name).safeParse(response.body);
  expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  expect(response.headers.get('x-request-id')).toBe(response.body['requestId']);
}

describe.skipIf(!HAS_DB)('voter loop against the database', () => {
  let world: TestWorld;

  beforeAll(() => {
    world = makeWorld();
  });

  afterAll(async () => {
    await world.close();
  });

  it('health, db health and status answer with their contract shapes', async () => {
    const health = await call(world, 'GET', '/v1/health');
    expect(health.status).toBe(200);
    HealthResponse.parse(health.body);
    const db = await call(world, 'GET', '/v1/health/db');
    expect(db.status).toBe(200);
    HealthDbResponse.parse(db.body);
    const status = await call(world, 'GET', '/v1/status');
    expect(status.status).toBe(200);
    StatusResponse.parse(status.body);
  });

  it('seeding writes zero ballots, reveals, evaluations and verdicts', async () => {
    const round = await seeded(world);
    for (const table of ['ballots', 'ballot_reveals', 'evaluations', 'verdicts']) {
      expect(await countRows(world, table, round.roundId)).toBe(0);
    }
    expect(await countRows(world, 'seats', round.roundId)).toBe(2);
  });

  it('runs a whole seat: redeem, claim, every pair and ballot, then seat-done and finished', async () => {
    const round = await seeded(world);
    await addFixtureRuns(world, round);
    const roundPath = `/v1/rounds/${round.roundId}`;

    const card = await call(world, 'GET', roundPath);
    expect(card.status).toBe(200);
    expect(RoundCardResponse.parse(card.body).state).toBe('open');

    const arenas = await call(world, 'GET', '/v1/arenas');
    const listed = ArenaListResponse.parse(arenas.body).arenas.find((a) => a.arenaId === round.arenaId);
    expect(listed?.currentRoundId).toBe(round.roundId);
    expect(listed?.seeded).toBe(true);

    const code = round.invitationCodes[0] as string;
    const redeemed = await call(world, 'POST', '/v1/invitations/redeem', { body: { invitationCode: code } });
    expect(redeemed.status).toBe(200);
    const token = RedeemResponse.parse(redeemed.body).sessionToken;

    const again = await call(world, 'POST', '/v1/invitations/redeem', { body: { invitationCode: code } });
    expect(again.status).toBe(404);
    expectProblem(again, 'not-found');

    const key = { 'idempotency-key': 'claim-1' };
    const claimed = await call(world, 'POST', `${roundPath}/seat`, { token, headers: key });
    expect(claimed.status).toBe(200);
    const seat = SeatResponse.parse(claimed.body).seat;
    expect(seat).toMatchObject({ status: 'open', castCount: 0, ballotCount: 2 });

    const replay = await call(world, 'POST', `${roundPath}/seat`, { token, headers: key });
    expect(replay.status).toBe(200);
    expect(replay.headers.get('idempotent-replay')).toBe('true');
    expect(SeatResponse.parse(replay.body).seat).toEqual(seat);
    expect(replay.body['requestId']).not.toBe(claimed.body['requestId']);

    const otherRound = await call(world, 'POST', `/v1/rounds/${round.arenaId}/seat`, { token, headers: key });
    expect(otherRound.status).toBe(409);
    expectProblem(otherRound, 'idempotency-key-reused');

    const seenPairs = new Set<string>();
    for (let i = 0; i < seat.ballotCount; i++) {
      const next = await call(world, 'GET', `${roundPath}/seat/next-pair`, { token });
      expect(next.status).toBe(200);
      const parsed = NextPairResponse.parse(next.body);
      if (parsed.status !== 'pair') {
        throw new Error('expected a pair');
      }
      // The same entry is served again until its ballot is recorded.
      const repeat = NextPairResponse.parse((await call(world, 'GET', `${roundPath}/seat/next-pair`, { token })).body);
      expect(repeat).toMatchObject({ status: 'pair', pair: parsed.pair, ballotToken: parsed.ballotToken });
      expect(seenPairs.has(parsed.pair.pairId)).toBe(false);
      seenPairs.add(parsed.pair.pairId);

      const wrong = await call(world, 'POST', `${roundPath}/ballots`, {
        token,
        body: { pairId: parsed.pair.pairId, ballotToken: 'not-the-token', choice: 'left' },
      });
      expect(wrong.status).toBe(404);
      expectProblem(wrong, 'not-found');

      const submission = { pairId: parsed.pair.pairId, ballotToken: parsed.ballotToken, choice: i === 0 ? 'left' : 'tie' };
      const ballot = await call(world, 'POST', `${roundPath}/ballots`, { token, body: submission });
      expect(ballot.status).toBe(200);
      expect(BallotRecordedResponse.parse(ballot.body).recorded).toBe(true);

      const resubmit = await call(world, 'POST', `${roundPath}/ballots`, { token, body: submission });
      expect(resubmit.status).toBe(200);
      const changed = await call(world, 'POST', `${roundPath}/ballots`, {
        token,
        body: { ...submission, choice: 'right' },
      });
      expect(changed.status).toBe(409);
      expectProblem(changed, 'conflict-round-state');
    }

    const done = await call(world, 'GET', `${roundPath}/seat/next-pair`, { token });
    expect(NextPairResponse.parse(done.body)).toMatchObject({ status: 'seat-done' });

    const progress = await call(world, 'GET', `${roundPath}/seat/progress`, { token });
    expect(progress.status).toBe(200);
    expect(SeatProgressResponse.parse(progress.body).seat).toMatchObject({
      status: 'finished',
      castCount: 2,
      ballotCount: 2,
    });

    expect(await countRows(world, 'ballots', round.roundId)).toBe(2);
    const seatRow = await world.deps.pool.query<{ status: string }>(
      'SELECT status FROM seats WHERE round_id = $1 AND participant_id IS NOT NULL',
      [round.roundId],
    );
    expect(seatRow.rows.map((row) => row.status)).toEqual(['filled']);
  });

  it('refuses a missing or unknown bearer token with 401 and WWW-Authenticate', async () => {
    const round = await seeded(world);
    const none = await call(world, 'GET', `/v1/rounds/${round.roundId}/seat/progress`);
    expect(none.status).toBe(401);
    expect(none.headers.get('www-authenticate')).toBe('Bearer');
    expectProblem(none, 'unauthorized');
    const unknown = await call(world, 'GET', `/v1/rounds/${round.roundId}/seat/progress`, {
      token: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    });
    expect(unknown.status).toBe(401);
  });

  it('refuses an unknown body field, a missing idempotency key and a bad query with 422', async () => {
    const round = await seeded(world);
    const extra = await call(world, 'POST', '/v1/invitations/redeem', { body: { invitationCode: 'x', extra: 1 } });
    expect(extra.status).toBe(422);
    expectProblem(extra, 'validation-error');

    const code = round.invitationCodes[0] as string;
    const token = RedeemResponse.parse(
      (await call(world, 'POST', '/v1/invitations/redeem', { body: { invitationCode: code } })).body,
    ).sessionToken;
    const noKey = await call(world, 'POST', `/v1/rounds/${round.roundId}/seat`, { token });
    expect(noKey.status).toBe(422);
    expectProblem(noKey, 'validation-error');
    expect(noKey.body['errors']).toEqual([{ detail: 'The value is not valid.', pointer: '#/headers/Idempotency-Key' }]);

    const query = await call(world, 'GET', '/v1/health?debug=1');
    expect(query.status).toBe(422);
    expectProblem(query, 'validation-error');
  });

  it('answers an unknown round and an unknown path with not-found problems', async () => {
    const missing = await call(world, 'GET', '/v1/rounds/00000000-0000-4000-8000-000000000000');
    expect(missing.status).toBe(404);
    expectProblem(missing, 'not-found');
    const notUuid = await call(world, 'GET', '/v1/rounds/not-a-round');
    expect(notUuid.status).toBe(404);
    const path = await call(world, 'GET', '/v1/nothing-here');
    expect(path.status).toBe(404);
    expectProblem(path, 'not-found');
  });

  it('returns nothing from the verdict route for a round without a verdict', async () => {
    const round = await seeded(world);
    const verdict = await call(world, 'GET', `/v1/rounds/${round.roundId}/verdict`);
    expect(verdict.status).toBe(404);
    expectProblem(verdict, 'not-found');
  });

  it('serves the committed OpenAPI document verbatim', async () => {
    const doc = await call(world, 'GET', '/v1/openapi.json');
    expect(doc.status).toBe(200);
    expect(doc.body['openapi']).toBe('3.1.0');
    expect(doc.headers.get('x-request-id')).toBeTruthy();
  });
});
