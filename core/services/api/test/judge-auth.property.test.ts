/**
 * Caller-class separation for the judge routes, against a migrated database. Runs only when
 * TEST_DATABASE_URL is set, like the other API tests.
 *
 * Feature: practice, Property 3
 * Judge token on V2 to V5 and the reveal route gives 403. No token or an unknown token on the
 * practice paths (X3, X4) gives 401. A judge token whose path round differs from its session
 * round gives 403. The voter-token-on-X3/X4 case is added in task 10.
 *
 * The X3 and X4 handlers do not exist yet. The 401 and 403 answers here come from judgeAuth,
 * mounted on /v1/rounds/:roundId/practice/*, which runs before any handler.
 *
 * **Validates: Requirements 2.2, 2.4, 2.5**
 */
import { randomUUID } from 'node:crypto';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/deps.ts';
import { HAS_DB, call, countRows, makeWorld, seeded, type TestWorld } from './helpers.ts';

const NUM_RUNS = 100;

interface RouteCase {
  readonly name: string;
  readonly method: 'GET' | 'POST';
  readonly path: (roundId: string) => string;
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
}

/** V2 to V5 and the new reveal route. */
const VOTER_ROUTES: readonly RouteCase[] = [
  { name: 'V2 seat', method: 'POST', path: (r) => `/v1/rounds/${r}/seat`, headers: { 'idempotency-key': 'judge-prop-3-key' } },
  { name: 'V3 next-pair', method: 'GET', path: (r) => `/v1/rounds/${r}/seat/next-pair` },
  {
    name: 'V4 ballots',
    method: 'POST',
    path: (r) => `/v1/rounds/${r}/ballots`,
    body: { pairId: 'p', ballotToken: 't', choice: 'left' },
  },
  { name: 'V5 progress', method: 'GET', path: (r) => `/v1/rounds/${r}/seat/progress` },
  { name: 'V6 reveal', method: 'GET', path: (r) => `/v1/rounds/${r}/seat/reveal` },
];

/** X3 and X4. */
const PRACTICE_ROUTES: readonly RouteCase[] = [
  { name: 'X3 next-pair', method: 'GET', path: (r) => `/v1/rounds/${r}/practice/next-pair` },
  {
    name: 'X4 ballots',
    method: 'POST',
    path: (r) => `/v1/rounds/${r}/practice/ballots`,
    body: { pairId: 'p', ballotToken: 't', choice: 'left' },
  },
];

const voterRoute = fc.constantFrom(...VOTER_ROUTES);
const practiceRoute = fc.constantFrom(...PRACTICE_ROUTES);
const unknownToken = fc.stringMatching(/^[A-Za-z0-9_-]{16,64}$/);

describe.skipIf(!HAS_DB)('Feature: practice, Property 3 caller-class separation (judge)', () => {
  let world: TestWorld;
  let roundId: string;
  let judgeToken: string;
  let voterCode: string;

  beforeAll(async () => {
    world = makeWorld();
    const round = await seeded(world);
    roundId = round.roundId;
    voterCode = round.invitationCodes[0] as string;
    const now = world.clock.now;
    const accountLinkId = randomUUID();
    await world.deps.pool.query('INSERT INTO account_links (id, cognito_sub, created_at) VALUES ($1, $2, $3)', [
      accountLinkId,
      `test-judge-${accountLinkId}`,
      new Date(now).toISOString(),
    ]);
    judgeToken = world.deps.newToken();
    await world.deps.pool.query(
      `INSERT INTO judge_sessions (id, round_id, account_link_id, token_hash, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        randomUUID(),
        roundId,
        accountLinkId,
        sha256Hex(judgeToken),
        new Date(now).toISOString(),
        new Date(now + world.deps.sessionTtlMs).toISOString(),
      ],
    );
  });

  afterAll(async () => {
    await world.close();
  });

  it('Feature: practice, Property 3: a judge token on V2 to V5 and the reveal route gives 403 forbidden', async () => {
    await fc.assert(
      fc.asyncProperty(voterRoute, async (route) => {
        const response = await call(world, route.method, route.path(roundId), {
          token: judgeToken,
          ...(route.body === undefined ? {} : { body: route.body }),
          ...(route.headers === undefined ? {} : { headers: route.headers }),
        });
        expect(response.status, route.name).toBe(403);
        expect(response.body['type'], route.name).toMatch(/forbidden$/);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: practice, Property 3: no token or an unknown token on X3 and X4 gives 401', async () => {
    await fc.assert(
      fc.asyncProperty(practiceRoute, fc.option(unknownToken, { nil: undefined }), async (route, token) => {
        const response = await call(world, route.method, route.path(roundId), {
          ...(token === undefined ? {} : { token }),
          ...(route.body === undefined ? {} : { body: route.body }),
        });
        expect(response.status, route.name).toBe(401);
        expect(response.headers.get('www-authenticate')).toBe('Bearer');
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: practice, Property 3: a voter token on X3 and X4 gives 403 forbidden and creates no ballot or pair row', async () => {
    // Real V1 redeem flow with a seeded voter invitation. Redeeming does not claim a seat.
    const code = voterCode;
    const redeemed = await call(world, 'POST', '/v1/invitations/redeem', { body: { invitationCode: code } });
    expect(redeemed.status).toBe(200);
    expect(redeemed.body['role']).toBe('voter');
    const voterToken = String(redeemed.body['sessionToken']);

    const ballotsBefore = await countRows(world, 'ballots', roundId);
    const pairsBefore = await countRows(world, 'sealed.pairs', roundId);
    await fc.assert(
      fc.asyncProperty(practiceRoute, async (route) => {
        const response = await call(world, route.method, route.path(roundId), {
          token: voterToken,
          ...(route.body === undefined ? {} : { body: route.body }),
        });
        expect(response.status, route.name).toBe(403);
        expect(response.headers.get('content-type'), route.name).toMatch(/application\/problem\+json/);
        expect(response.body['type'], route.name).toMatch(/forbidden$/);
        expect(response.body['status'], route.name).toBe(403);
        expect(await countRows(world, 'ballots', roundId), route.name).toBe(ballotsBefore);
        expect(await countRows(world, 'sealed.pairs', roundId), route.name).toBe(pairsBefore);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: practice, Property 3: a judge token on another round gives 403', async () => {
    await fc.assert(
      fc.asyncProperty(
        practiceRoute,
        fc.uuid().filter((id) => id !== roundId),
        async (route, otherRound) => {
          const response = await call(world, route.method, route.path(otherRound), {
            token: judgeToken,
            ...(route.body === undefined ? {} : { body: route.body }),
          });
          expect(response.status, route.name).toBe(403);
          expect(response.body['type'], route.name).toMatch(/forbidden$/);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
