import { z } from 'zod';
import { RequestIdSchema } from './src/common.js';

/**
 * The RFC 9457 problem registry. One entry per problem name. The error mapper,
 * the route declarations and the tests all read it.
 */

export const PROBLEM_NAMES = [
  'validation-error',
  'unauthorized',
  'forbidden',
  'not-found',
  'idempotency-key-reused',
  'conflict-round-state',
  'evaluation-not-ready',
  'rate-limited',
  'budget-exhausted',
  'insufficient-credits',
  'model-refused',
  'upstream-model-error',
  'service-paused',
  'dependency-unavailable',
  'internal-error',
] as const;

export type ProblemName = (typeof PROBLEM_NAMES)[number];

/**
 * The HTTP status of each problem, as literal types. The typed responses of problemResponses are
 * keyed by these literals. A test proves each value equals PROBLEMS[name].status.
 */
export const PROBLEM_STATUS = {
  'validation-error': 422,
  unauthorized: 401,
  forbidden: 403,
  'not-found': 404,
  'idempotency-key-reused': 409,
  'conflict-round-state': 409,
  'evaluation-not-ready': 409,
  'rate-limited': 429,
  'budget-exhausted': 402,
  'insufficient-credits': 402,
  'model-refused': 422,
  'upstream-model-error': 502,
  'service-paused': 503,
  'dependency-unavailable': 503,
  'internal-error': 500,
} as const satisfies Record<ProblemName, number>;

/** The reasons a conflict-round-state problem can carry. Each has one fixed detail template. */
export const CONFLICT_ROUND_STATE_REASONS = [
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
  'token-recorded-with-different-choice',
  'token-recorded-with-different-record',
] as const;

export type ConflictRoundStateReason = (typeof CONFLICT_ROUND_STATE_REASONS)[number];

export interface ProblemType {
  readonly name: ProblemName;
  /** Relative URI `/v1/problems/<name>`, unique, never changes once released. */
  readonly type: string;
  /** Fixed text, never built from request data. */
  readonly title: string;
  readonly status: number;
  /** Named extension members. */
  readonly extensions: z.ZodRawShape;
  /** Response headers the problem always carries. */
  readonly headers: readonly string[];
  /** Response headers the problem may carry. */
  readonly optionalHeaders: readonly string[];
  /**
   * Fixed detail templates, keyed by reason. Static strings only: no template
   * takes request data. `default` is the template when no reason applies.
   */
  readonly details: Readonly<Record<string, string>>;
  /** Route ids that return this problem. Filled by problemResponses(). */
  readonly routes: string[];
  /** Set while no shipped route returns this type yet. */
  readonly reserved?: { readonly until: string };
}

type Def = Omit<ProblemType, 'type' | 'routes' | 'headers' | 'optionalHeaders'> &
  Partial<Pick<ProblemType, 'headers' | 'optionalHeaders'>>;

const make = (d: Def): ProblemType => ({
  headers: [],
  optionalHeaders: [],
  ...d,
  type: `/v1/problems/${d.name}`,
  routes: [],
});

const conflictDetails: Readonly<Record<ConflictRoundStateReason, string>> = {
  'no-seat-available': 'No seat is available in this round.',
  'seat-not-assigned': 'This identity has no seat in this round.',
  'seat-not-open': 'The seat is not open.',
  'seat-not-closed': 'The seat is not closed.',
  'workflow-cap-reached': 'The seat has reached its limit for this workflow.',
  'task-already-shown': 'This task was already shown to the seat.',
  'not-in-seat-schedule': 'This pair is not in the seat schedule.',
  'round-complete': 'The round is complete.',
  'round-closed': 'The round is closed.',
  'identity-already-seated': 'This identity already holds a seat in this round.',
  'token-recorded-with-different-choice': 'This ballot token was already recorded with a different choice.',
  'token-recorded-with-different-record': 'This ballot token was already recorded with a different record.',
};

/**
 * The named extension members of each problem, with their Zod types kept, so a problem body type
 * can be derived per name. PROBLEMS reads these same objects, so the runtime schemas do not change.
 */
export const PROBLEM_EXTENSIONS = {
  'validation-error': {
    errors: z.array(z.object({ detail: z.string().max(2048), pointer: z.string().max(2048) })),
  },
  unauthorized: {},
  forbidden: {},
  'not-found': {},
  'idempotency-key-reused': { reason: z.enum(['different-body', 'in-flight']) },
  'conflict-round-state': {
    engineCode: z.enum(['SeatError', 'ConflictError']),
    reason: z.enum(CONFLICT_ROUND_STATE_REASONS),
  },
  // The enum is pinned by the runner spec, so this stays a plain string until then.
  'evaluation-not-ready': { evaluationState: z.string().min(1).max(128) },
  'rate-limited': { retryAfterSeconds: z.number().int().nonnegative() },
  'budget-exhausted': { scope: z.literal('model-spend') },
  'insufficient-credits': {},
  'model-refused': {},
  'upstream-model-error': { retryable: z.boolean() },
  'service-paused': { scope: z.literal('model-runs') },
  'dependency-unavailable': { dependency: z.literal('database') },
  'internal-error': {},
} as const satisfies Record<ProblemName, z.ZodRawShape>;

export const PROBLEMS: Readonly<Record<ProblemName, ProblemType>> = {
  'validation-error': make({
    name: 'validation-error',
    title: 'Validation error',
    status: 422,
    extensions: PROBLEM_EXTENSIONS['validation-error'],
    details: { default: 'The request did not pass validation.' },
  }),
  unauthorized: make({
    name: 'unauthorized',
    title: 'Unauthorized',
    status: 401,
    extensions: PROBLEM_EXTENSIONS.unauthorized,
    headers: ['WWW-Authenticate'],
    details: { default: 'Authentication is missing or not valid.' },
  }),
  forbidden: make({
    name: 'forbidden',
    title: 'Forbidden',
    status: 403,
    extensions: PROBLEM_EXTENSIONS.forbidden,
    details: { default: 'This caller may not use this route.' },
  }),
  'not-found': make({
    name: 'not-found',
    title: 'Not found',
    status: 404,
    extensions: PROBLEM_EXTENSIONS['not-found'],
    details: { default: 'The requested resource was not found.' },
  }),
  'idempotency-key-reused': make({
    name: 'idempotency-key-reused',
    title: 'Idempotency key reused',
    status: 409,
    extensions: PROBLEM_EXTENSIONS['idempotency-key-reused'],
    details: {
      'different-body': 'This idempotency key was already used with a different request.',
      'in-flight': 'A request with this idempotency key is still in progress.',
    },
  }),
  'conflict-round-state': make({
    name: 'conflict-round-state',
    title: 'Conflict with round state',
    status: 409,
    extensions: PROBLEM_EXTENSIONS['conflict-round-state'],
    details: conflictDetails,
  }),
  'evaluation-not-ready': make({
    name: 'evaluation-not-ready',
    title: 'Evaluation not ready',
    status: 409,
    extensions: PROBLEM_EXTENSIONS['evaluation-not-ready'],
    details: { default: 'The evaluation is not ready for this action.' },
    reserved: { until: 'creator spec' },
  }),
  'rate-limited': make({
    name: 'rate-limited',
    title: 'Rate limited',
    status: 429,
    extensions: PROBLEM_EXTENSIONS['rate-limited'],
    headers: ['Retry-After'],
    details: { default: 'Too many requests. Retry after the stated delay.' },
  }),
  'budget-exhausted': make({
    name: 'budget-exhausted',
    title: 'Budget exhausted',
    status: 402,
    extensions: PROBLEM_EXTENSIONS['budget-exhausted'],
    details: { default: 'The model spend cap is used up.' },
    reserved: { until: 'model-runs spec' },
  }),
  'insufficient-credits': make({
    name: 'insufficient-credits',
    title: 'Insufficient credits',
    status: 402,
    extensions: PROBLEM_EXTENSIONS['insufficient-credits'],
    details: { default: 'The credit balance does not cover this run.' },
    reserved: { until: 'payments spec' },
  }),
  'model-refused': make({
    name: 'model-refused',
    title: 'Model refused',
    status: 422,
    extensions: PROBLEM_EXTENSIONS['model-refused'],
    details: { default: 'The model declined to produce an output.' },
    reserved: { until: 'model-runs spec' },
  }),
  'upstream-model-error': make({
    name: 'upstream-model-error',
    title: 'Upstream model error',
    status: 502,
    extensions: PROBLEM_EXTENSIONS['upstream-model-error'],
    details: { default: 'The model service returned an error.' },
    reserved: { until: 'model-runs spec' },
  }),
  'service-paused': make({
    name: 'service-paused',
    title: 'Service paused',
    status: 503,
    extensions: PROBLEM_EXTENSIONS['service-paused'],
    optionalHeaders: ['Retry-After'],
    details: { default: 'Model runs are paused.' },
    reserved: { until: 'model-runs spec' },
  }),
  'dependency-unavailable': make({
    name: 'dependency-unavailable',
    title: 'Dependency unavailable',
    status: 503,
    extensions: PROBLEM_EXTENSIONS['dependency-unavailable'],
    details: { default: 'A required dependency is unavailable.' },
  }),
  'internal-error': make({
    name: 'internal-error',
    title: 'Internal error',
    status: 500,
    extensions: PROBLEM_EXTENSIONS['internal-error'],
    details: { default: 'The server could not complete the request.' },
  }),
};

/** Shape of the members every problem carries. */
const baseShape = {
  type: z.string().min(1).max(2048),
  title: z.string().min(1).max(2048),
  status: z.number().int().min(400).max(599),
  detail: z.string().min(1).max(2048),
  instance: z.string().min(1).max(2048),
  requestId: RequestIdSchema,
};

const instanceMatchesRequestId = (p: { instance: string; requestId: string }): boolean =>
  p.instance === `urn:request:${p.requestId}`;
const INSTANCE_MESSAGE = 'instance must equal urn:request:<requestId>';

/** Base problem schema. `instance` must equal `urn:request:` followed by `requestId`. */
export const ProblemBaseSchema = z
  .object(baseShape)
  .refine(instanceMatchesRequestId, { path: ['instance'], message: INSTANCE_MESSAGE });

/** The output types of a problem's own extension members. Empty for a problem with none. */
type ExtensionsOf<N extends ProblemName> = {
  -readonly [K in keyof (typeof PROBLEM_EXTENSIONS)[N]]: z.output<(typeof PROBLEM_EXTENSIONS)[N][K]>;
};

/**
 * The body type of one problem: the base members, its literal type URI and status, and its own
 * extensions. Distributes over a union of names, so a status shared by several names gives the
 * union of their bodies.
 */
export type ProblemBodyOf<N extends ProblemName> = N extends ProblemName
  ? {
      type: `/v1/problems/${N}`;
      title: string;
      status: (typeof PROBLEM_STATUS)[N];
      detail: string;
      instance: string;
      requestId: string;
    } & ExtensionsOf<N>
  : never;

/**
 * The full schema of one problem type: base members, the fixed type and status, and its extensions.
 * Typed by the name, so a route's handler sees the body each problem requires.
 */
export function problemSchema<N extends ProblemName>(name: N): z.ZodType<ProblemBodyOf<N>> {
  const entry = PROBLEMS[name];
  const schema = z
    .object({
      ...baseShape,
      type: z.literal(entry.type),
      status: z.literal(entry.status),
      ...entry.extensions,
    })
    .refine(instanceMatchesRequestId, { path: ['instance'], message: INSTANCE_MESSAGE })
    .meta({ id: `Problem_${name}` });
  // The runtime schema reads the same entry the type reads (PROBLEM_EXTENSIONS, PROBLEM_STATUS and
  // the `/v1/problems/<name>` type URI). Tests check that each literal equals its PROBLEMS entry.
  return schema as unknown as z.ZodType<ProblemBodyOf<N>>;
}

/**
 * The fixed detail text for a problem and reason. It takes no request data:
 * only a name and a reason from a fixed list. With no reason, uses `default`.
 */
export function problemDetail(name: ProblemName, reason?: string): string {
  const details = PROBLEMS[name].details;
  const text = Object.hasOwn(details, reason ?? 'default') ? details[reason ?? 'default'] : undefined;
  if (text === undefined) {
    throw new Error(`Problem "${name}" has no detail template for reason "${reason ?? 'default'}"`);
  }
  return text;
}

/** One problem response entry. `B` is the body type of the problems merged under one status. */
export interface ProblemResponse<B = unknown> {
  readonly description: string;
  readonly headers?: z.ZodObject;
  readonly content: { readonly 'application/problem+json': { readonly schema: z.ZodType<B> } };
}

/** The names in N whose status is S. */
type NamesWithStatus<N extends ProblemName, S> = N extends ProblemName
  ? (typeof PROBLEM_STATUS)[N] extends S
    ? N
    : never
  : never;

/**
 * The `responses` entries for a set of problem names, keyed by each problem's status as a literal.
 * Names that share a status give one key, whose schema is typed as the union of their bodies.
 * A status no listed name has is not a key.
 */
export type ProblemResponses<N extends ProblemName> = {
  [S in (typeof PROBLEM_STATUS)[N]]: ProblemResponse<ProblemBodyOf<NamesWithStatus<N, S>>>;
};

/**
 * Builds the `responses` entries for the problems a route returns.
 *
 * Design choice: the route is known through a first argument, `routeId`
 * (method and path template, e.g. 'post /v1/invitations/redeem'), so the
 * registry can record which routes return which problem and an unregistered
 * name fails with a message that names the route and the problem.
 *
 * Names are checked at the type level (ProblemName) and at runtime. The result type has one literal
 * status key per distinct status of the names, so a route's handler type sees every documented error.
 * Names that share a status (409, 402, 503) merge into one response whose
 * schema is a union of the schemas, so none overwrites another.
 */
export function problemResponses<const N extends readonly ProblemName[]>(
  routeId: string,
  names: N,
): ProblemResponses<N[number]> {
  const byStatus = new Map<number, ProblemType[]>();
  for (const name of names) {
    if (!Object.hasOwn(PROBLEMS, name)) {
      throw new Error(`Route "${routeId}" names problem "${String(name)}", which is not in the problem registry`);
    }
    const entry = PROBLEMS[name];
    if (!entry.routes.includes(routeId)) entry.routes.push(routeId);
    const list = byStatus.get(entry.status) ?? [];
    if (!list.includes(entry)) list.push(entry);
    byStatus.set(entry.status, list);
  }

  const out: Partial<Record<number, ProblemResponse>> = {};
  for (const [status, entries] of byStatus) {
    const schemas: z.ZodType[] = entries.map((e) => problemSchema(e.name));
    const [first, ...rest] = schemas;
    const schema = first === undefined ? z.never() : rest.length === 0 ? first : z.union([first, ...rest]);

    // A header is required only when every merged entry requires it.
    const headerRequired = new Map<string, boolean>();
    for (const e of entries) {
      const required = new Set(e.headers);
      for (const h of [...e.headers, ...e.optionalHeaders]) {
        headerRequired.set(h, (headerRequired.get(h) ?? true) && required.has(h));
      }
    }
    for (const e of entries) {
      for (const h of headerRequired.keys()) {
        if (!e.headers.includes(h)) headerRequired.set(h, false);
      }
    }
    const headerShape: Record<string, z.ZodType> = {};
    for (const [h, required] of headerRequired) {
      headerShape[h] = required ? z.string() : z.string().optional();
    }

    const response: ProblemResponse = {
      description: entries.map((e) => e.title).join('; '),
      ...(headerRequired.size > 0 ? { headers: z.object(headerShape) } : {}),
      content: { 'application/problem+json': { schema } },
    };
    out[status] = response;
  }
  return out as ProblemResponses<N[number]>;
}
