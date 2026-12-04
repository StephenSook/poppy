import { createRoute, z } from '@hono/zod-openapi';
import { problemResponses, type ProblemName } from '../../problems.js';
import { IdSchema, IdempotencyKeyHeaderSchema, IsoTimeSchema, request, voterResponse } from '../common.js';
import { ChoiceSchema, PairViewSchema, VoterBallotSubmissionSchema } from '../engine-aligned.js';

/**
 * The voter route group: five routes, declarations only. V1 needs no token. V2 to V5 take the
 * opaque voter session token as a bearer credential. V2 takes an Idempotency-Key. V4 takes none,
 * because its ballotToken is the idempotency key.
 */

export const VOTER_PATHS = {
  redeem: '/v1/invitations/redeem',
  seat: '/v1/rounds/{roundId}/seat',
  nextPair: '/v1/rounds/{roundId}/seat/next-pair',
  ballots: '/v1/rounds/{roundId}/ballots',
  progress: '/v1/rounds/{roundId}/seat/progress',
  reveal: '/v1/rounds/{roundId}/seat/reveal',
} as const;

/** Name of the bearer security scheme for the voter class. The generator (task 21) registers it. */
export const VOTER_SECURITY_SCHEME = 'voterBearer';
const voterSecurity = [{ [VOTER_SECURITY_SCHEME]: [] as string[] }];

/** Route id as problemResponses records it: lowercase method, a space, the path template. */
const routeId = (method: 'get' | 'post', path: string): string => `${method} ${path}`;
const problems = <const N extends readonly ProblemName[]>(method: 'get' | 'post', path: string, names: N) =>
  problemResponses(routeId(method, path), names);

const NoQuery = z.strictObject({});
const RoundParams = request({ roundId: IdSchema });
const json = <T extends z.ZodType>(schema: T) => ({ 'application/json': { schema } });

// ---------------------------------------------------------------- schemas

/** V1 request. The invitation code is single-use and is never logged. */
export const RedeemBody = request({ invitationCode: z.string().min(1).max(256) }).meta({ id: 'RedeemBody' });

/** V1 response. The session token is the opaque bearer token for V2 to V5. */
export const RedeemResponse = voterResponse({
  sessionToken: z.string().min(1),
  expiresAt: IsoTimeSchema,
  role: z.enum(['voter', 'judge']),
}).meta({ id: 'RedeemResponse' });

/** One seat's own progress. Counts of this seat only, never a tally. */
export const SeatProgress = z
  .strictObject({
    status: z.enum(['open', 'finished', 'expired']),
    castCount: z.number().int().nonnegative(),
    ballotCount: z.number().int().nonnegative(),
    deadlineAt: IsoTimeSchema,
  })
  .meta({ id: 'SeatProgress' });

/** V2 response. */
export const SeatResponse = voterResponse({ seat: SeatProgress }).meta({ id: 'SeatResponse' });

/** V5 response. */
export const SeatProgressResponse = voterResponse({ seat: SeatProgress }).meta({ id: 'SeatProgressResponse' });

/** V3 response: the next pair with its ballot token, or seat-done. */
export const NextPairResponse = z
  .discriminatedUnion('status', [
    voterResponse({ status: z.literal('pair'), pair: PairViewSchema, ballotToken: z.string().min(1) }),
    voterResponse({ status: z.literal('seat-done') }),
  ])
  .meta({ id: 'NextPairResponse' });

/** V4 response. No reveal and nothing that depends on the choice. */
export const BallotRecordedResponse = voterResponse({ recorded: z.literal(true) }).meta({
  id: 'BallotRecordedResponse',
});

/** One of the caller's own counted ballots, with the output that was the workflow's. */
export const RevealBallot = z
  .strictObject({
    pairId: IdSchema,
    choice: ChoiceSchema,
    workflowOutputId: IdSchema,
  })
  .meta({ id: 'RevealBallot' });

/** V6 response: not available yet (no ballots member), or the caller's own ballots with the reveal. */
export const RevealResponse = z
  .discriminatedUnion('available', [
    voterResponse({ available: z.literal(false) }),
    voterResponse({ available: z.literal(true), ballots: z.array(RevealBallot) }),
  ])
  .meta({ id: 'RevealResponse' });

// ----------------------------------------------------------------- routes

/** V1 */
export const redeemInvitation = createRoute({
  method: 'post',
  path: VOTER_PATHS.redeem,
  tags: ['voter'],
  // A strict empty query: an unknown query parameter is refused with 422 before the single-use
  // invitation is read, so no request part reaches the handler unchecked.
  request: { query: NoQuery, body: { content: json(RedeemBody), required: true } },
  responses: {
    200: { description: 'Session created', content: json(RedeemResponse) },
    ...problems('post', VOTER_PATHS.redeem, ['validation-error', 'not-found', 'rate-limited', 'internal-error']),
  },
});

/** V2 request. A strict empty object: the seat is claimed from the token and the path, so no field is read. */
export const ClaimSeatBody = request({}).meta({ id: 'ClaimSeatBody' });

/** V2. Requires Idempotency-Key. */
export const claimSeat = createRoute({
  method: 'post',
  path: VOTER_PATHS.seat,
  tags: ['voter'],
  security: voterSecurity,
  request: {
    params: RoundParams,
    query: NoQuery,
    headers: IdempotencyKeyHeaderSchema,
    // Not required: a client may send no body at all. A JSON body, when sent, must be {}.
    body: { content: json(ClaimSeatBody), required: false },
  },
  responses: {
    200: { description: 'The voter seat in this round', content: json(SeatResponse) },
    ...problems('post', VOTER_PATHS.seat, [
      'validation-error',
      'unauthorized',
      'forbidden',
      'not-found',
      'idempotency-key-reused',
      'conflict-round-state',
      'rate-limited',
      'internal-error',
    ]),
  },
});

/** V3 */
export const getNextPair = createRoute({
  method: 'get',
  path: VOTER_PATHS.nextPair,
  tags: ['voter'],
  security: voterSecurity,
  request: { params: RoundParams, query: NoQuery },
  responses: {
    200: { description: 'The next pair, or seat-done', content: json(NextPairResponse) },
    ...problems('get', VOTER_PATHS.nextPair, [
      'validation-error',
      'unauthorized',
      'forbidden',
      'not-found',
      'conflict-round-state',
      'rate-limited',
      'internal-error',
    ]),
  },
});

/** V4. No Idempotency-Key header: the ballotToken is the key. */
export const submitBallot = createRoute({
  method: 'post',
  path: VOTER_PATHS.ballots,
  tags: ['voter'],
  security: voterSecurity,
  request: {
    params: RoundParams,
    query: NoQuery,
    body: { content: json(VoterBallotSubmissionSchema), required: true },
  },
  responses: {
    200: { description: 'The ballot is recorded', content: json(BallotRecordedResponse) },
    ...problems('post', VOTER_PATHS.ballots, [
      'validation-error',
      'unauthorized',
      'forbidden',
      'not-found',
      'conflict-round-state',
      'rate-limited',
      'internal-error',
    ]),
  },
});

/** V5 */
export const getSeatProgress = createRoute({
  method: 'get',
  path: VOTER_PATHS.progress,
  tags: ['voter'],
  security: voterSecurity,
  request: { params: RoundParams, query: NoQuery },
  responses: {
    200: { description: 'This seat progress', content: json(SeatProgressResponse) },
    ...problems('get', VOTER_PATHS.progress, [
      'validation-error',
      'unauthorized',
      'forbidden',
      'not-found',
      'rate-limited',
      'internal-error',
    ]),
  },
});

/** V6 */
export const getReveal = createRoute({
  method: 'get',
  path: VOTER_PATHS.reveal,
  tags: ['voter'],
  security: voterSecurity,
  request: { params: RoundParams, query: NoQuery },
  responses: {
    200: { description: 'The reveal for this seat, or not available yet', content: json(RevealResponse) },
    ...problems('get', VOTER_PATHS.reveal, [
      'validation-error',
      'unauthorized',
      'forbidden',
      'not-found',
      'rate-limited',
      'internal-error',
    ]),
  },
});

/** The voter group, in V-number order. */
export const voterRoutes = [
  redeemInvitation,
  claimSeat,
  getNextPair,
  submitBallot,
  getSeatProgress,
  getReveal,
] as const;
