import { ENGINE_ERROR_CODES, type EngineErrorCode } from '@poppy/engine/browser';
import { PROBLEMS, problemDetail, type ConflictRoundStateReason, type ProblemName } from '../../problems.js';

/**
 * The engine error mapping. `toProblem` is pure: it reads `code` and one selector from the error,
 * picks one row of ENGINE_ERROR_ROWS, and builds a registered problem body from fixed text. It never
 * copies `message` or a `details` value. It does no logging; it returns the log fields instead.
 */

/** Route ids (method and path template, as problemResponses records them) where a verdict gate maps to not-found. */
export const VERDICT_ROUTE_IDS: readonly string[] = ['get /v1/verdicts', 'get /v1/rounds/{roundId}/verdict'];

/** Where a PlanError came from. Only a plan read from a request body is the caller's fault. */
export type PlanSource = 'request' | 'stored';

export interface ToProblemContext {
  readonly requestId: string;
  /** Route id of the handler that caught the error. Absent means a route that is not a verdict route. */
  readonly routeId?: string;
  /** Where a PlanError came from. Absent means stored or configured, which is a server fault. */
  readonly planSource?: PlanSource;
}

/**
 * The log fields the caller writes. `selector` is always a fixed value: a listed row's own
 * selector, `absent`, `unlisted`, or `*`. It is never text taken from the error as given.
 */
export interface ToProblemLog {
  readonly code: EngineErrorCode | 'unknown';
  readonly selector: string;
}

export interface ProblemBody {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail: string;
  readonly instance: string;
  readonly requestId: string;
  readonly [extension: string]: unknown;
}

export interface ToProblemResult {
  readonly name: ProblemName;
  readonly status: number;
  readonly body: ProblemBody;
  readonly log: ToProblemLog;
}

export const SELECTOR_ABSENT = 'absent';
export const SELECTOR_UNLISTED = 'unlisted';
export const SELECTOR_ANY = '*';

type Outcome =
  | { readonly kind: 'internal' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'conflict'; readonly reason: ConflictRoundStateReason }
  | { readonly kind: 'validation'; readonly pointer: string }
  /** A PlanError: validation-error for a request body, internal-error otherwise. */
  | { readonly kind: 'plan' }
  /** A VerdictGateError: not-found on the verdict routes, internal-error elsewhere. */
  | { readonly kind: 'verdict-gate' };

/** One row of the mapping: a code, one selector value, and the single outcome. */
export interface EngineErrorRow {
  readonly code: EngineErrorCode;
  /** `details.reason`, `details.status` for VerdictGateError, `field/reason` for ValidationError, or `*`. */
  readonly selector: string;
  readonly outcome: Outcome;
}

const internal: Outcome = { kind: 'internal' };
const notFound: Outcome = { kind: 'not-found' };
const conflict = (reason: ConflictRoundStateReason): Outcome => ({ kind: 'conflict', reason });
const invalidField = (field: string): Outcome => ({ kind: 'validation', pointer: `/${field}` });

const SEAT_CONFLICT_REASONS = [
  'no-seat-available',
  'seat-not-assigned',
  'seat-not-open',
  'seat-not-closed',
  'workflow-cap-reached',
  'task-already-shown',
  'not-in-seat-schedule',
  'round-complete',
  'round-closed',
  'identity-already-seated',
] as const satisfies readonly ConflictRoundStateReason[];

/**
 * The ValidationError pairs a client request can cause, as [field, reason] taken from the engine
 * (ballots.ts recordBallot, translate.ts). A client sends only pairId, ballotToken and choice, and
 * only these pairs map to a 422 with a pointer. Every other ValidationError is internal-error:
 * the server-built values (seatDeadline, roundDeadline, studyIdentity, now, seatId, taskId,
 * workflowId, evidenceClass, mapping, state, and the pair view and id source) are never the
 * client's fault, and so is any pair that is not listed here, whatever its field.
 */
export const CLIENT_VALIDATION_PAIRS = [
  ['choice', 'missing'],
  ['choice', 'unknown'],
  ['ballotToken', 'missing'],
  ['ballotToken', 'invalid'],
  ['pairId', 'missing'],
  ['pairId', 'invalid'],
] as const satisfies readonly (readonly [string, string])[];

/** The row selector of a ValidationError: the field and the reason, joined. */
export const validationSelector = (field: string, reason: string): string => `${field}/${reason}`;

/** PlanError fields that may become a pointer. Any other name gives the pointer of the whole body. */
const PLAN_POINTER_FIELDS: readonly string[] = [
  'workflowsPerArena',
  'tasksPerWorkflow',
  'countedBallotsPerTaskPerWorkflow',
  'seats',
  'ballotsPerSeat',
  'tasksPerWorkflowPerSeat',
  'totalBallots',
];

export const ENGINE_ERROR_ROWS: readonly EngineErrorRow[] = [
  { code: 'PlanError', selector: SELECTOR_ANY, outcome: { kind: 'plan' } },

  { code: 'ValidationError', selector: validationSelector('state', 'state-not-frozen'), outcome: internal },
  ...CLIENT_VALIDATION_PAIRS.map(
    ([field, reason]): EngineErrorRow => ({
      code: 'ValidationError',
      selector: validationSelector(field, reason),
      outcome: invalidField(field),
    }),
  ),

  { code: 'SeatError', selector: 'seat-not-found', outcome: notFound },
  ...SEAT_CONFLICT_REASONS.map((r): EngineErrorRow => ({ code: 'SeatError', selector: r, outcome: conflict(r) })),
  { code: 'SeatError', selector: 'seat-not-released', outcome: internal },
  { code: 'SeatError', selector: 'already-replaced', outcome: internal },
  { code: 'SeatError', selector: 'seat-id-taken', outcome: internal },

  { code: 'ConflictError', selector: 'token-recorded-with-different-choice', outcome: conflict('token-recorded-with-different-choice') },
  { code: 'ConflictError', selector: 'token-recorded-with-different-record', outcome: conflict('token-recorded-with-different-record') },

  { code: 'ExclusionError', selector: 'seat-not-found', outcome: internal },
  { code: 'ExclusionError', selector: 'round-complete', outcome: internal },
  { code: 'ExclusionError', selector: 'round-closed', outcome: internal },
  { code: 'ExclusionError', selector: 'reason-not-in-frozen-list', outcome: internal },

  { code: 'VerdictGateError', selector: 'open', outcome: { kind: 'verdict-gate' } },
  { code: 'VerdictGateError', selector: 'closed', outcome: { kind: 'verdict-gate' } },

  { code: 'HeldOutError', selector: 'sealed-bodies-missing', outcome: internal },
  { code: 'HeldOutError', selector: 'sealed-bodies-mismatch', outcome: internal },
  { code: 'HeldOutError', selector: 'redaction-incomplete', outcome: internal },
  { code: 'HeldOutError', selector: 'task-set-not-retired', outcome: notFound },
  { code: 'HeldOutError', selector: 'task-not-in-set', outcome: notFound },

  // The rating input is built by the server from stored records, never from a client body, so a
  // failed rating check or seed commitment is always the server's fault. The reason is not a selector.
  { code: 'RatingInputError', selector: SELECTOR_ANY, outcome: internal },
  { code: 'SeedCommitmentError', selector: SELECTOR_ANY, outcome: internal },
];

const rowKey = (code: string, selector: string): string => `${code}\u0000${selector}`;
const ROW_INDEX: ReadonlyMap<string, EngineErrorRow> = new Map(ENGINE_ERROR_ROWS.map((r) => [rowKey(r.code, r.selector), r]));
const KNOWN_CODES: ReadonlySet<string> = new Set(ENGINE_ERROR_CODES);

/** Reads one own data property without running a getter. Never throws. */
function ownValue(target: unknown, key: string): unknown {
  try {
    if (typeof target !== 'object' || target === null) return undefined;
    const d = Object.getOwnPropertyDescriptor(target, key);
    return d !== undefined && 'value' in d ? d.value : undefined;
  } catch {
    return undefined;
  }
}

function build(name: ProblemName, requestId: string, reason?: string, extra: Record<string, unknown> = {}): ProblemBody {
  const p = PROBLEMS[name];
  return {
    type: p.type,
    title: p.title,
    status: p.status,
    detail: problemDetail(name, reason),
    instance: `urn:request:${requestId}`,
    requestId,
    ...extra,
  };
}

function resolve(outcome: Outcome, ctx: ToProblemContext): ProblemBody {
  switch (outcome.kind) {
    case 'not-found':
      return build('not-found', ctx.requestId);
    case 'conflict': {
      const engineCode = outcome.reason.startsWith('token-recorded') ? 'ConflictError' : 'SeatError';
      return build('conflict-round-state', ctx.requestId, outcome.reason, { engineCode, reason: outcome.reason });
    }
    case 'validation':
      return build('validation-error', ctx.requestId, undefined, {
        errors: [{ detail: 'The value is not valid.', pointer: outcome.pointer }],
      });
    case 'verdict-gate':
      return ctx.routeId !== undefined && VERDICT_ROUTE_IDS.includes(ctx.routeId)
        ? build('not-found', ctx.requestId)
        : build('internal-error', ctx.requestId);
    case 'plan':
      return build('internal-error', ctx.requestId);
    case 'internal':
      return build('internal-error', ctx.requestId);
  }
}

/**
 * Maps one engine error to one registered problem. Pure and total: an unknown code, or an absent,
 * non-string or unlisted selector, gives the internal-error problem and never throws.
 */
export function toProblem(error: unknown, ctx: ToProblemContext): ToProblemResult {
  const rawCode = ownValue(error, 'code');
  const code: EngineErrorCode | 'unknown' =
    typeof rawCode === 'string' && KNOWN_CODES.has(rawCode) ? (rawCode as EngineErrorCode) : 'unknown';
  const details = ownValue(error, 'details');

  const finish = (body: ProblemBody, selector: string): ToProblemResult => ({
    name: nameOf(body),
    status: body.status,
    body,
    log: { code, selector },
  });

  if (code === 'unknown') return finish(build('internal-error', ctx.requestId), SELECTOR_ABSENT);

  if (code === 'PlanError') {
    if (ctx.planSource !== 'request') return finish(build('internal-error', ctx.requestId), SELECTOR_ANY);
    const field = ownValue(details, 'field');
    const pointer = typeof field === 'string' && PLAN_POINTER_FIELDS.includes(field) ? `/${field}` : '';
    return finish(resolve({ kind: 'validation', pointer }, ctx), SELECTOR_ANY);
  }

  if (code === 'RatingInputError' || code === 'SeedCommitmentError') {
    return finish(build('internal-error', ctx.requestId), SELECTOR_ANY);
  }

  const reasonValue = ownValue(details, code === 'VerdictGateError' ? 'status' : 'reason');
  const reason = typeof reasonValue === 'string' ? reasonValue : undefined;

  if (code === 'ValidationError') {
    // Selected by the exact (field, reason) pair. A missing, non-string or unlisted pair is internal-error.
    // Only fixed selectors are logged: a listed row's own selector, or SELECTOR_UNLISTED. The raw field
    // and reason can come from malformed data (a JSON key, for example), so they are never logged.
    const fieldValue = ownValue(details, 'field');
    const field = typeof fieldValue === 'string' ? fieldValue : undefined;
    if (field === undefined || reason === undefined) return finish(build('internal-error', ctx.requestId), SELECTOR_ABSENT);
    const row = ROW_INDEX.get(rowKey(code, validationSelector(field, reason)));
    if (row !== undefined) return finish(resolve(row.outcome, ctx), row.selector);
    return finish(build('internal-error', ctx.requestId), SELECTOR_UNLISTED);
  }

  const row = reason === undefined ? undefined : ROW_INDEX.get(rowKey(code, reason));
  if (row !== undefined) return finish(resolve(row.outcome, ctx), row.selector);

  // An unlisted reason is never logged as given: it is not a value the table names.
  return finish(build('internal-error', ctx.requestId), reason === undefined ? SELECTOR_ABSENT : SELECTOR_UNLISTED);
}

function nameOf(body: ProblemBody): ProblemName {
  for (const [name, entry] of Object.entries(PROBLEMS)) {
    if (entry.type === body.type) return name as ProblemName;
  }
  return 'internal-error';
}
