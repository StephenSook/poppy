// Problem fixtures built from the contract's own problem registry and parsed with the contract's
// Zod schemas before use. They reach the UI through the real client mutator (poppyFetch), so the
// error object under test is the one the generated client throws.
import {
  CONFLICT_ROUND_STATE_REASONS,
  PROBLEMS,
  PROBLEM_NAMES,
  problemDetail,
  problemSchema,
  type ProblemName,
} from '@poppy/contract';
import { ApiNonProblemError, ApiProblemError, configureApiClient, poppyFetch } from '@poppy/api-client';
import fc from 'fast-check';
import { vi } from 'vitest';

export const TEST_BASE_URL = 'https://api.example.test';

type Extensions = Record<string, unknown>;

/** The extension members of one problem, with the detail reason they imply (if any). */
function extensionArb(name: ProblemName): fc.Arbitrary<{ ext: Extensions; reason?: string }> {
  switch (name) {
    case 'validation-error':
      return fc
        .array(
          fc.record({
            detail: fc.string({ maxLength: 64 }),
            pointer: fc.string({ maxLength: 64 }),
          }),
          { maxLength: 5 },
        )
        .map((errors) => ({ ext: { errors } }));
    case 'idempotency-key-reused':
      return fc
        .constantFrom('different-body', 'in-flight')
        .map((reason) => ({ ext: { reason }, reason }));
    case 'conflict-round-state':
      return fc
        .record({
          engineCode: fc.constantFrom('SeatError', 'ConflictError'),
          reason: fc.constantFrom(...CONFLICT_ROUND_STATE_REASONS),
        })
        .map((ext) => ({ ext, reason: ext.reason }));
    case 'evaluation-not-ready':
      return fc
        .string({ minLength: 1, maxLength: 128 })
        .map((evaluationState) => ({ ext: { evaluationState } }));
    case 'rate-limited':
      return fc.nat({ max: 86_400 }).map((retryAfterSeconds) => ({ ext: { retryAfterSeconds } }));
    case 'budget-exhausted':
      return fc.constant({ ext: { scope: 'model-spend' } });
    case 'upstream-model-error':
      return fc.boolean().map((retryable) => ({ ext: { retryable } }));
    case 'service-paused':
      return fc.constant({ ext: { scope: 'model-runs' } });
    case 'dependency-unavailable':
      return fc.constant({ ext: { dependency: 'database' } });
    default:
      return fc.constant({ ext: {} });
  }
}

/** Builds one problem body for `name` from the registry and parses it with the contract schema. */
export function buildProblem(name: ProblemName, requestId: string, ext: Extensions, reason?: string): unknown {
  const entry = PROBLEMS[name];
  const body = {
    type: entry.type,
    title: entry.title,
    status: entry.status,
    detail: problemDetail(name, reason),
    instance: `urn:request:${requestId}`,
    requestId,
    ...ext,
  };
  return problemSchema(name).parse(body);
}

/** Any contract-valid problem body, for the given problem names (default: every name in the registry). */
export function contractProblemArbFor(names: readonly ProblemName[]): fc.Arbitrary<unknown> {
  return fc
    .record({
      name: fc.constantFrom(...names),
      requestId: fc.string({ minLength: 1, maxLength: 128 }),
    })
    .chain(({ name, requestId }) =>
      extensionArb(name).map(({ ext, reason }) => buildProblem(name, requestId, ext, reason)),
    );
}

/** Any contract-valid problem body, for any problem name in the registry. */
export const contractProblemArb: fc.Arbitrary<unknown> = contractProblemArbFor(PROBLEM_NAMES);

/**
 * The problem names the practice ballot operation (POST /v1/rounds/{roundId}/practice/ballots)
 * documents in core/packages/contract/src/routes/practice.ts.
 */
export const PRACTICE_BALLOT_PROBLEM_NAMES = [
  'validation-error',
  'unauthorized',
  'forbidden',
  'not-found',
  'conflict-round-state',
  'rate-limited',
  'internal-error',
] as const satisfies readonly ProblemName[];

/** Contract-valid problems the practice ballot route documents. */
export const practiceBallotProblemArb: fc.Arbitrary<unknown> = contractProblemArbFor(PRACTICE_BALLOT_PROBLEM_NAMES);

/** Stubs fetch to answer with `status` and `body`, then returns what the real client throws. */
export async function clientErrorFor(
  status: number,
  body: string,
  contentType: string | null,
): Promise<ApiProblemError | ApiNonProblemError> {
  configureApiClient(TEST_BASE_URL);
  const headers: Record<string, string> = contentType === null ? {} : { 'content-type': contentType };
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(body, { status, headers }))),
  );
  try {
    await poppyFetch<unknown>('/v1/arenas');
  } catch (error) {
    if (error instanceof ApiProblemError || error instanceof ApiNonProblemError) return error;
    throw error;
  } finally {
    vi.unstubAllGlobals();
  }
  throw new Error(`Expected the client to throw for status ${status}`);
}

/** Sends a contract problem body through the client as application/problem+json. */
export function clientErrorForProblem(problem: unknown): Promise<ApiProblemError | ApiNonProblemError> {
  const status = (problem as { status: number }).status;
  return clientErrorFor(status, JSON.stringify(problem), 'application/problem+json');
}
