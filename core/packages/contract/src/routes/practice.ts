import { createRoute, z } from '@hono/zod-openapi';
import { problemResponses, type ProblemName } from '../../problems.js';
import { IdSchema, request, voterResponse } from '../common.js';
import { PairViewSchema, VoterBallotSubmissionSchema } from '../engine-aligned.js';

/**
 * The practice route group: two routes, declarations only. Both take the opaque judge session
 * token as a bearer credential. X4 takes no Idempotency-Key header, because its ballotToken is the
 * idempotency key.
 */

export const PRACTICE_PATHS = {
  nextPair: '/v1/rounds/{roundId}/practice/next-pair',
  ballots: '/v1/rounds/{roundId}/practice/ballots',
} as const;

/** Name of the bearer security scheme for the judge class. The generator registers it. */
export const JUDGE_SECURITY_SCHEME = 'judgeBearer';
const judgeSecurity = [{ [JUDGE_SECURITY_SCHEME]: [] as string[] }];

/** Route id as problemResponses records it: lowercase method, a space, the path template. */
const routeId = (method: 'get' | 'post', path: string): string => `${method} ${path}`;
const problems = <const N extends readonly ProblemName[]>(method: 'get' | 'post', path: string, names: N) =>
  problemResponses(routeId(method, path), names);

const NoQuery = z.strictObject({});
const RoundParams = request({ roundId: IdSchema });
const json = <T extends z.ZodType>(schema: T) => ({ 'application/json': { schema } });

// ---------------------------------------------------------------- schemas

/** X3 response: the same pair view as the voter's next pair, plus the practice ballot token. */
export const NextPracticePairResponse = voterResponse({
  pair: PairViewSchema,
  ballotToken: z.string().min(1),
}).meta({ id: 'NextPracticePairResponse' });

/**
 * X4 response. `reveal` carries only the workflow's output id: the one documented practice
 * exception, shown only after the practice ballot is recorded.
 */
export const PracticeBallotResponse = voterResponse({
  recorded: z.literal(true),
  reveal: z.strictObject({ workflowOutputId: z.string().min(1) }),
}).meta({ id: 'PracticeBallotResponse' });

// ----------------------------------------------------------------- routes

/**
 * X3. A 404 not-found means either the arena has no retired practice set, or the judge session
 * has seen every practice pair (detail: 'You have seen every practice pair.').
 */
export const getNextPracticePair = createRoute({
  method: 'get',
  path: PRACTICE_PATHS.nextPair,
  tags: ['practice'],
  security: judgeSecurity,
  request: { params: RoundParams, query: NoQuery },
  responses: {
    200: { description: 'The next practice pair, with its ballot token', content: json(NextPracticePairResponse) },
    ...problems('get', PRACTICE_PATHS.nextPair, [
      'validation-error',
      'unauthorized',
      'forbidden',
      'not-found',
      'rate-limited',
      'internal-error',
    ]),
  },
});

/** X4. No Idempotency-Key header: the ballotToken is the key, as for V4. */
export const submitPracticeBallot = createRoute({
  method: 'post',
  path: PRACTICE_PATHS.ballots,
  tags: ['practice'],
  security: judgeSecurity,
  request: {
    params: RoundParams,
    query: NoQuery,
    body: { content: json(VoterBallotSubmissionSchema), required: true },
  },
  responses: {
    200: { description: 'The practice ballot is recorded, with its reveal', content: json(PracticeBallotResponse) },
    ...problems('post', PRACTICE_PATHS.ballots, [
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

/** The practice group, in X-number order. */
export const practiceRoutes = [getNextPracticePair, submitPracticeBallot] as const;
