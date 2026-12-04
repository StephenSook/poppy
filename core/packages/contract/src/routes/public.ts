import { createRoute, z } from '@hono/zod-openapi';
import { problemResponses, type ProblemName } from '../../problems.js';
import { CursorPageQuery, HashSchema, IdSchema, IsoTimeSchema, RequestIdSchema, request, response } from '../common.js';
import { RoundPlanSchema, RatingResultSchema, RoundStatusSchema } from '../engine-aligned.js';

/**
 * The public route group: ten routes, no token, no idempotency key, declarations only.
 * P5 (docs page) and P12 (task commitments) are PLANNED and not declared here.
 */

/** Route id as problemResponses records it: lowercase method, a space, the path template. */
const routeId = (method: 'get', path: string): string => `${method} ${path}`;

export const PUBLIC_PATHS = {
  health: '/v1/health',
  healthDb: '/v1/health/db',
  status: '/v1/status',
  openapi: '/v1/openapi.json',
  arenas: '/v1/arenas',
  round: '/v1/rounds/{roundId}',
  verdicts: '/v1/verdicts',
  verdict: '/v1/rounds/{roundId}/verdict',
  exportManifest: '/v1/exports/{releaseId}',
  exportFile: '/v1/exports/{releaseId}/{fileName}',
} as const;

/** The verdict routes (P8, P9). Kept in step with VERDICT_ROUTE_IDS in errors/to-problem.ts by a test. */
export const PUBLIC_VERDICT_ROUTE_IDS: readonly string[] = [
  routeId('get', PUBLIC_PATHS.verdicts),
  routeId('get', PUBLIC_PATHS.verdict),
];

/** Strict empty query: any query parameter is refused. */
const NoQuery = z.strictObject({});

/** The required header on a non-JSON response. */
const RequestIdHeader = z.object({ 'X-Request-Id': RequestIdSchema });

// ---------------------------------------------------------------- schemas

/** Names the source of a number: a ledger table, or a generated fact file, with its query or file name. */
const Evidence = z.string().min(1);

/** P1 and P2 bodies. */
export const HealthResponse = response({ status: z.literal('ok') }).meta({ id: 'HealthResponse' });
export const HealthDbResponse = response({ status: z.literal('ok'), checkedAt: IsoTimeSchema }).meta({
  id: 'HealthDbResponse',
});

/** P3. null means "no data from the source", never a placeholder zero. */
export const StatusResponse = response({
  modelBudget: z.object({
    usedUsd: z.number().nonnegative().nullable(),
    capUsd: z.number().positive(),
    evidence: Evidence,
  }),
  runsCompleted: z.object({
    count: z.number().int().nonnegative().nullable(),
    evidence: Evidence,
  }),
  lastBatchAt: z.object({
    at: IsoTimeSchema.nullable(),
    evidence: Evidence,
  }),
}).meta({ id: 'StatusResponse' });

/** P6. `seeded` is true when the row was created by seeding. Seeding creates zero votes. */
export const ArenaListResponse = response({
  arenas: z.array(
    z.object({
      arenaId: IdSchema,
      arenaKind: z.string().min(1),
      name: z.string().min(1),
      summary: z.string(),
      currentRoundId: IdSchema.nullable(),
      seeded: z.boolean(),
    }),
  ),
}).meta({ id: 'ArenaListResponse' });

/** P7. Carries the seed commitment and never the seed. No tally, no seat counts. */
export const RoundCardResponse = response({
  roundId: IdSchema,
  arenaId: IdSchema,
  plan: RoundPlanSchema,
  deadlineAt: IsoTimeSchema,
  envelopeHash: HashSchema,
  taskSetHash: HashSchema,
  seedCommitment: HashSchema,
  state: RoundStatusSchema,
  seeded: z.boolean(),
}).meta({ id: 'RoundCardResponse' });

/** P8. */
export const VerdictListResponse = response({
  items: z.array(z.object({ roundId: IdSchema, arenaId: IdSchema })),
  nextCursor: z.string().nullable(),
}).meta({ id: 'VerdictListResponse' });

/**
 * P9. Public, post-completion, complete rounds only. Records carry a workflow id, a task id and a
 * workflow-or-baseline result. They never carry a pair id, a ballot token, a seat id or a side.
 */
export const VerdictResponse = response({
  roundId: IdSchema,
  arenaId: IdSchema,
  roundStatus: z.literal('complete'),
  ratingVerdictText: z.string().min(1),
  recompute: z.object({
    plan: RoundPlanSchema,
    workflowIds: z.array(IdSchema),
    taskIds: z.array(IdSchema),
    records: z.array(z.object({ taskId: IdSchema, workflowId: IdSchema, result: RatingResultSchema })),
    attempts: z.array(
      z.object({ workflowId: IdSchema, attemptNumber: z.union([z.literal(1), z.literal(2)]) }),
    ),
    resampleCount: z.number().int().positive(),
    seed: z.string().min(1),
    seedCommitment: HashSchema,
  }),
}).meta({ id: 'VerdictResponse' });

/** The seven allowlisted export file names. Never a free path. */
export const EXPORT_FILE_NAMES = [
  'manifest.json',
  'rounds.csv',
  'evaluations.csv',
  'tasks.csv',
  'seats.csv',
  'ballots.csv',
  'voters.csv',
] as const;

export const ExportFileNameSchema = z.enum(EXPORT_FILE_NAMES);

/** No path separator, and no leading dot, so `..` and `.` are refused. */
const ReleaseIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);

export const ExportReleaseParams = request({ releaseId: ReleaseIdSchema });
export const ExportParams = request({ releaseId: ReleaseIdSchema, fileName: ExportFileNameSchema });

export const ExportManifestResponse = response({
  releaseId: ReleaseIdSchema,
  files: z.array(z.object({ fileName: ExportFileNameSchema, contentType: z.string().min(1) })),
}).meta({ id: 'ExportManifestResponse' });

const RoundParams = request({ roundId: IdSchema });

/**
 * The manifest.json export file, served verbatim as a JSON object. Its members belong to the
 * export spec (an open question), so none is invented here: the schema is an open object, which
 * is how public responses stay additive. A client that must hash the file reads the raw body bytes
 * and does not re-serialize the parsed value.
 */
export const ExportManifestFileSchema = z.looseObject({}).meta({ id: 'ExportManifestFile' });

// ----------------------------------------------------------------- routes

const json = <T extends z.ZodType>(schema: T) => ({ 'application/json': { schema } });

/** Declares one public GET route. The route id given to problemResponses matches PUBLIC_VERDICT_ROUTE_IDS. */
const problems = <const N extends readonly ProblemName[]>(path: string, names: N) =>
  problemResponses(routeId('get', path), names);

/** P1 */
export const getHealth = createRoute({
  method: 'get',
  path: PUBLIC_PATHS.health,
  tags: ['public'],
  request: { query: NoQuery },
  responses: {
    200: { description: 'The service is up', content: json(HealthResponse) },
    ...problems(PUBLIC_PATHS.health, ['validation-error', 'internal-error']),
  },
});

/** P2 */
export const getHealthDb = createRoute({
  method: 'get',
  path: PUBLIC_PATHS.healthDb,
  tags: ['public'],
  request: { query: NoQuery },
  responses: {
    200: { description: 'The database answered one cheap read', content: json(HealthDbResponse) },
    ...problems(PUBLIC_PATHS.healthDb, ['validation-error', 'dependency-unavailable', 'internal-error']),
  },
});

/** P3 */
export const getStatus = createRoute({
  method: 'get',
  path: PUBLIC_PATHS.status,
  tags: ['public'],
  request: { query: NoQuery },
  responses: {
    200: { description: 'Budget and run facts, each with its evidence', content: json(StatusResponse) },
    ...problems(PUBLIC_PATHS.status, ['validation-error', 'rate-limited', 'internal-error']),
  },
});

/** P4. The committed document, verbatim. Not a body with a requestId, so the header is required. */
export const getOpenApiDocument = createRoute({
  method: 'get',
  path: PUBLIC_PATHS.openapi,
  tags: ['public'],
  request: { query: NoQuery },
  responses: {
    200: {
      description: 'The OpenAPI 3.1 document, verbatim',
      headers: RequestIdHeader,
      content: json(z.looseObject({ openapi: z.string() })),
    },
    ...problems(PUBLIC_PATHS.openapi, ['validation-error', 'internal-error']),
  },
});

/** P6 */
export const getArenas = createRoute({
  method: 'get',
  path: PUBLIC_PATHS.arenas,
  tags: ['public'],
  request: { query: NoQuery },
  responses: {
    200: { description: 'The arenas', content: json(ArenaListResponse) },
    ...problems(PUBLIC_PATHS.arenas, ['validation-error', 'rate-limited', 'internal-error']),
  },
});

/** P7 */
export const getRound = createRoute({
  method: 'get',
  path: PUBLIC_PATHS.round,
  tags: ['public'],
  request: { params: RoundParams, query: NoQuery },
  responses: {
    200: { description: 'The round card', content: json(RoundCardResponse) },
    ...problems(PUBLIC_PATHS.round, ['validation-error', 'not-found', 'rate-limited', 'internal-error']),
  },
});

/** P8. Complete rounds only. */
export const getVerdicts = createRoute({
  method: 'get',
  path: PUBLIC_PATHS.verdicts,
  tags: ['public'],
  request: { query: CursorPageQuery },
  responses: {
    200: { description: 'Rounds with a verdict', content: json(VerdictListResponse) },
    ...problems(PUBLIC_PATHS.verdicts, ['validation-error', 'not-found', 'rate-limited', 'internal-error']),
  },
});

/** P9. Nothing unless the round is complete. */
export const getVerdict = createRoute({
  method: 'get',
  path: PUBLIC_PATHS.verdict,
  tags: ['public'],
  request: { params: RoundParams, query: NoQuery },
  responses: {
    200: { description: 'The stored verdict and its recompute data', content: json(VerdictResponse) },
    ...problems(PUBLIC_PATHS.verdict, ['validation-error', 'not-found', 'rate-limited', 'internal-error']),
  },
});

/** P10 */
export const getExportManifest = createRoute({
  method: 'get',
  path: PUBLIC_PATHS.exportManifest,
  tags: ['public'],
  request: { params: ExportReleaseParams, query: NoQuery },
  responses: {
    200: { description: 'The files of one release', content: json(ExportManifestResponse) },
    ...problems(PUBLIC_PATHS.exportManifest, ['not-found', 'validation-error', 'rate-limited', 'internal-error']),
  },
});

/** P11. File bytes, allowlisted names only. Not a body with a requestId, so the header is required. */
export const getExportFile = createRoute({
  method: 'get',
  path: PUBLIC_PATHS.exportFile,
  tags: ['public'],
  request: { params: ExportParams, query: NoQuery },
  responses: {
    200: {
      description:
        'One export file, served verbatim. manifest.json is a JSON object (application/json, shape owned by the export spec); the six .csv files are text/csv.',
      headers: RequestIdHeader,
      content: {
        'text/csv': { schema: z.string() },
        'application/json': { schema: ExportManifestFileSchema },
      },
    },
    ...problems(PUBLIC_PATHS.exportFile, ['not-found', 'validation-error', 'rate-limited', 'internal-error']),
  },
});

/** The public group, in P-number order. */
export const publicRoutes = [
  getHealth,
  getHealthDb,
  getStatus,
  getOpenApiDocument,
  getArenas,
  getRound,
  getVerdicts,
  getVerdict,
  getExportManifest,
  getExportFile,
] as const;
