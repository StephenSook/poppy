# Design Document: api-contract

## Overview

This spec designs `core/packages/contract`, the one package that defines the HTTP contract of the `/v1` API. Zod schemas are the source of truth. Every route is declared with `createRoute` from `@hono/zod-openapi`, with request and response schemas. A script emits OpenAPI 3.1 to `core/packages/contract/openapi.json`, which is committed. CI regenerates it and fails on any diff. `services/api` serves the same document at `/v1/openapi.json`. Every error is RFC 9457 `application/problem+json`, and every problem type is listed in `core/packages/contract/problems.ts`.

The contract covers six caller classes: public, voter, practice (guest and judge), creator, buyer and webhook. Its main job is to hold the blinding line at the HTTP boundary. A voter submits only `pairId`, `ballotToken` and `choice`. A voter receives only a `PairView` exactly as the engine's browser entry defines it. No voter, judge or guest response holds an arm, a workflow id or version, a creator, a model name, a baseline flag, a side label, a round state, another voter's ballot token or seat id, or any link from a pair to its workflow. The one narrow exception is the practice ballot reveal (see "Blinding at the boundary"), which belongs to the later practice spec.

Only a first thin vote slice is implemented by this spec's tasks: ten public routes and five voter routes. The routes of later specs are designed here so the shapes agree, but they are added to the package, and to `openapi.json`, by those later specs, additively. This keeps the committed document honest: it lists only routes that exist and ran. Everything not in the slice is labelled PLANNED.

Notation: TypeScript, because the steering fixes the stack (TypeScript strict, Zod, Hono). Schema sketches are Zod 4 style. Names in sketches are design names, not yet code.

Pinned versions, read from the npm registry on 2026-11-24 and to be installed exactly (no range):

| Package | Version | Note |
|---|---|---|
| zod | 4.6.7 | Zod 4 API: `z.strictObject`, `z.iso.datetime()`, `z.toJSONSchema` |
| @hono/zod-openapi | 1.6.3 | peer: zod ^4, hono >=4.10 |
| hono | 4.13.21 | satisfies the peer range |

Versions of vitest, fast-check, msw and orval are read from the registry and pinned when each is first added. They are not stated here because they have not been read.

## Architecture

```mermaid
graph TD
    subgraph contract["core/packages/contract"]
        S[Zod schemas<br/>common, engine-aligned, per route]
        R[Route declarations<br/>createRoute]
        P[problems.ts<br/>problem registry]
        G[scripts/generate-openapi.ts]
        O[openapi.json<br/>committed]
        S --> R
        P --> R
        R --> G
        G --> O
    end
    E["@poppy/engine/browser<br/>types, ENGINE_ERROR_CODES"] --> S
    API["core/services/api<br/>Hono on Lambda"] -->|"app.openapi(route, handler)"| R
    API -->|serves| O
    O --> ORV["core/packages/api-client<br/>Orval generated, MSW mocks (designed only)"]
    ORV --> WEB["core/packages/arena-web and app web apps"]
    API --> ENG["@poppy/engine (server entry)"]
    API --> DB["core/packages/db<br/>round state, sessions, idempotency keys"]
    CI["CI gate: regenerate and diff"] --> O
```

Boundaries:

- The contract package depends at runtime only on `zod`, `hono`, `@hono/zod-openapi` and `@poppy/engine/browser` (for `ENGINE_ERROR_CODES` and the voter types). It never imports the engine's server entry. The engine's server-entry types are imported in tests only, as types, to prove the schemas equal them.
- `services/api` imports routes from the contract and supplies handlers. It adds no route that the contract does not declare. A coverage test enforces both directions for the mounted set.
- Browser code never imports the contract directly. It imports the generated `api-client`.
- `core/` names no app. Arena-specific facts (names, caps) arrive through data, not through schema literals.

### Package layout

```
core/packages/contract/
  package.json              exact pinned dependencies
  tsconfig.json             strict
  problems.ts               the RFC 9457 problem registry (path fixed by steering)
  openapi.json              generated, committed, never edited by hand
  src/
    common.ts               RequestId, HashSchema, envelope helpers, ids, timestamps, pagination
    engine-aligned.ts       Choice, PairView, VoterBallotSubmission, RoundPlan, RoundStatus,
                            EvidenceClass, EngineErrorCode, TaskCommitment
    routes/
      public.ts             health, db health, status, arenas, round card, verdicts, exports, openapi
      voter.ts              redeem, seat, next pair, ballot, progress
      practice.ts           PLANNED, later spec
      creator.ts            PLANNED, later spec
      buyer.ts              PLANNED, later spec
      webhook.ts            PLANNED, later spec
    registry.ts             the list of shipped route groups (what openapi.json contains)
    guards/forbidden-keys.ts  denylist, per-schema allowlists, scanner (shared by tests and API guard)
    index.ts
  scripts/generate-openapi.ts
  test/                     Vitest and fast-check
```

## Request pipeline

Every route runs through one fixed middleware order in `services/api`. The contract states the order. The api spec implements it.

```mermaid
sequenceDiagram
    participant C as Client
    participant GW as API Gateway
    participant A as Hono app
    participant D as DB
    C->>GW: request
    GW->>A: invoke
    A->>A: 1 assign requestId, read receive time (now)
    A->>A: 2 logger starts (allowlisted fields only)
    A->>A: 3 rate limit by class and subject
    A->>A: 4 authenticate: class from token (none for public)
    A->>A: 5 strict validation (zod-openapi defaultHook emits problem)
    A->>D: 6 idempotency lookup (routes that need it)
    A->>A: 7 handler
    A->>A: 8 blinded-class response guard (forbidden-key scan)
    A-->>C: JSON body with requestId, X-Request-Id header
    Note over A: onError maps EngineError or thrown errors to a problem
```

## Components and Interfaces

### Component 1: Common schemas (`src/common.ts`)

**Purpose**: One shape for ids, time, hashes, request ids, pagination and the response envelope.

```ts
import { z } from 'zod';

export const RequestIdSchema = z.string().min(1).max(128).meta({ id: 'RequestId' });

/** Every JSON success body is built with this. Response objects are NOT strict, so a field may be added later. */
export const response = <T extends z.ZodRawShape>(shape: T) =>
  z.object({ requestId: RequestIdSchema, ...shape });

/** Every request body is built with this. Unknown fields are refused. */
export const request = <T extends z.ZodRawShape>(shape: T) => z.strictObject(shape);

export const IdSchema = z.string().min(1).max(128);           // opaque server ids
export const IsoTimeSchema = z.iso.datetime();                // wire time; the engine uses epoch milliseconds

/** SHA-256 of the UTF-8 bytes, lowercase hex. The rating engine uses the same encoding. */
export const HashSchema = z.string().regex(/^[0-9a-f]{64}$/).meta({ id: 'Hash' });

export const CursorPageQuery = request({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(), // bound is a design choice, not measured
});
```

**Responsibilities**:
- `response()` guarantees `requestId` on every JSON success body. `request()` guarantees strictness. Route files use only these two builders, and a test checks the output schemas.
- Wire time is ISO 8601. The API converts to and from the engine's epoch milliseconds at the edge.
- Non-JSON responses (the docs page, export file bytes, the OpenAPI document) carry `X-Request-Id` as a header. The OpenAPI document is itself exempt from a body `requestId` because it is a verbatim file. The header still applies.
- `envelopeHash`, `taskSetHash` and `seedCommitment` are all `HashSchema`. What content the envelope hash covers belongs to the pre-registration spec (open question).
- The `seeded` flag: a `seeded: boolean` member appears only on responses that can return seeded rows. In the slice those are the arena list (per arena item) and the round card. `true` means the row was created by seeding, so a screen can label it. Seeding creates zero votes, and no response uses `seeded` to carry a number.

### Component 2: Engine-aligned schemas (`src/engine-aligned.ts`)

**Purpose**: Voter and engine-facing schemas that must match the engine's public types exactly.

```ts
import { ENGINE_ERROR_CODES } from '@poppy/engine/browser';

export const ChoiceSchema = z.enum(['left', 'right', 'tie']);
export const EvidenceClassSchema = z.enum(['counted', 'judge', 'guest']);
export const RoundStatusSchema = z.enum(['open', 'complete', 'closed']);
export const EngineErrorCodeSchema = z.enum(ENGINE_ERROR_CODES);
// PlanError | ValidationError | SeatError | ConflictError | ExclusionError | VerdictGateError | HeldOutError
// The rating branch adds RatingInputError and SeedCommitmentError (see "Rating names" below).

export const RoundPlanSchema = z.object({
  workflowsPerArena: z.number().int().positive(),
  tasksPerWorkflow: z.number().int().positive(),
  countedBallotsPerTaskPerWorkflow: z.number().int().positive(),
  seats: z.number().int().positive(),
  ballotsPerSeat: z.number().int().positive(),
  tasksPerWorkflowPerSeat: z.number().int().positive(),
}).meta({ id: 'RoundPlan' });

/** Exactly the five fields of the engine PairView. Strict, so a sixth field is a type error and a test failure.
 *  The engine's PairView has no length bound. The 262,144 character bound is applied by the server before it builds
 *  the pair, and by this schema on output. A max length does not change the TypeScript type, so the type equality test holds. */
export const PairViewSchema = z.strictObject({
  pairId: z.string().min(1),
  leftOutputId: z.string().min(1),
  rightOutputId: z.string().min(1),
  leftOutput: z.string().max(262144),
  rightOutput: z.string().max(262144),
}).meta({ id: 'PairView' });

/** Exactly VoterBallotSubmission. Nothing else is read from a client. */
export const VoterBallotSubmissionSchema = z.strictObject({
  pairId: z.string().min(1),
  ballotToken: z.string().min(1),
  choice: ChoiceSchema,
}).meta({ id: 'VoterBallotSubmission' });

export const TaskCommitmentSchema = z.object({
  taskId: z.string().min(1),
  commitment: HashSchema,
}).meta({ id: 'TaskCommitment' });
```

**Responsibilities**:
- A type-level test proves `z.infer<typeof PairViewSchema>` equals the engine's `PairView`, and likewise for `VoterBallotSubmission`, `RoundPlan`, `Choice`, `EvidenceClass`, `RoundStatus`, `EngineErrorCode` and `TaskCommitment`. A change in the engine fails the contract's typecheck.
- `PairView` and `VoterBallotSubmission` are strict in both directions. Because the engine fixes `PairView` at five fields, `/v1` can never add a field to it. A change would need `/v2` and a `CONTRACT:` commit.
- `RoundStatus`, `EvidenceClass`, `TaskCommitment` and `SeatStatus` are not exported by the engine's browser entry. They are declared here as literals and proven equal to the server entry's types in tests (type-only import).
- The tally schema (`TallyCountsSchema`) is removed. No response in this contract carries a tally. The tally key names stay in the voter-response denylist (see "Blinding at the boundary").

#### Rating names (not importable until engine/rating-engine merges)

The rating types come from the rating-engine design on branch `engine/rating-engine`. This package cannot import them until that branch merges. Until then the verdict schemas below are declared from the design, and no test imports a rating name. A later task, run after the merge, adds:

- a type-only test proving the recompute `records` item schema equals `RatingRecord` and the `attempts` item schema equals `AttemptEntry`;
- a type-only test proving `z.infer` of `recompute` is assignable to `Omit<RatingInput, 'hash'>`. This holds because `plan` is the full `RoundPlan`, which is assignable to `PartialRoundPlan`, and `resampleCount` is required here while optional there;
- a type-only test proving `RatingResultSchema` equals `RatingResult`;
- the two new engine error codes in the mapping (see "Engine error mapping"). The rating branch adds `RatingInputError` and `SeedCommitmentError` to `ENGINE_ERROR_CODES`, each with details `{ field, reason }`.

Before the merge, `EngineErrorCodeSchema` is built from the engine's current `ENGINE_ERROR_CODES` and the totality test runs over that list. The post-merge task adds the rows, and the totality test then covers the new codes.

### Component 3: Problem registry (`problems.ts`)

**Purpose**: One entry per problem type. The error mapper, the route declarations and the tests all read it.

```ts
export interface ProblemType {
  readonly name: string;                 // e.g. 'validation-error'
  readonly type: string;                 // relative URI '/v1/problems/<name>', unique, never changes once released
  readonly title: string;                // fixed text, never built from request data
  readonly status: number;
  readonly extensions: z.ZodRawShape;    // named extension members
  readonly headers?: readonly string[];  // e.g. ['Retry-After']
  readonly routes: readonly string[];    // filled from route declarations at build time
  readonly reserved?: { readonly until: string }; // set when no shipped route returns it yet
}

export const ProblemBaseSchema = z.object({
  type: z.string().max(2048),
  title: z.string().max(2048),
  status: z.number().int(),
  detail: z.string().max(2048),
  instance: z.string().max(2048),
  requestId: RequestIdSchema,            // at most 128 characters
});
```

Rules:
- `type` is a relative URI reference `/v1/problems/<name>`. RFC 9457 allows relative references. The base is the API origin. The value is part of the contract once released.
- `title` is a fixed string per type. `detail` comes from a fixed message template per type and reason. It never echoes a request value, a task body, an output, an id or a token.
- `type`, `title`, `detail` and `instance` are at most 2,048 characters. `requestId` is at most 128 characters.
- `instance` is `urn:request:<requestId>`, so a problem report ties to the log line.
- A problem is returned with `Content-Type: application/problem+json`.

### Component 4: Route declarations (`src/routes/*`)

**Purpose**: Each route is a `createRoute({...})` value. `services/api` calls `app.openapi(route, handler)`. The generator registers the same route values, with no handlers, into an `OpenAPIHono` registry and calls `getOpenAPI31Document`. A test at implementation proves the call works (see Testing Strategy).

```ts
export const redeemInvitation = createRoute({
  method: 'post',
  path: '/v1/invitations/redeem',
  tags: ['voter'],
  request: { body: { content: { 'application/json': { schema: RedeemBody } }, required: true } },
  responses: {
    200: { description: 'Session created', content: { 'application/json': { schema: RedeemResponse } } },
    ...problemResponses(['validation-error', 'not-found', 'rate-limited', 'internal-error']),
  },
});
```

`problemResponses(names)` looks the names up in `problems.ts`, so a route cannot name a problem that is not registered. It also fills `ProblemType.routes`.

### Component 5: Forbidden-key guard (`src/guards/forbidden-keys.ts`)

**Purpose**: One scanner used by tests (against schemas and against live responses) and by the API as a runtime guard on blinded-class responses.

```ts
export const FORBIDDEN_KEY_PATTERNS: readonly RegExp[] = [
  /^arm$/i, /^side/i, /workflow/i, /creator/i, /baseline/i, /model/i,
  /^roundState$/i, /^mapping$/i, /^seatId$/i, /^taskId$/i, /^pairWorkflow/i,
];

/** The single documented exception. It is keyed by schema id, so it applies to that one schema and no other. */
export const KEY_EXCEPTIONS: Readonly<Record<string, readonly string[]>> = {
  PracticeBallotResponse: ['workflowOutputId'],   // PLANNED, practice spec
};

export function collectSchemaKeys(schema: z.ZodType): Set<string>;   // via z.toJSONSchema(schema, { io: 'output' }), walks properties, items, anyOf, oneOf, allOf, $defs
export function findForbiddenKeys(value: unknown, opts?: { schemaId?: string }): string[]; // runtime walk of a JSON value, returns key paths only
```

`leftOutputId`, `rightOutputId`, `leftOutput`, `rightOutput` do not match any pattern. `seatId` and `taskId` are forbidden in voter-class responses because a voter has no use for them and a seat id of another voter is forbidden by steering. The scanner skips a key only when `opts.schemaId` names a schema whose exception list holds that exact key. No other schema, and no other key, is skipped.

## Data Models

### Caller classes and tokens

| Class | Token | Obtained by | Who may call |
|---|---|---|---|
| public | none | not needed | anyone |
| voter | opaque session token, `Authorization: Bearer` | redeem a single-use invitation | study identity with a `voter` session |
| practice | opaque session token | guest session (bot-check) or judge session | guest, judge |
| creator | Cognito-issued token, `Authorization: Bearer` | sign-in route in the app | account with role `creator` from our database |
| buyer | Cognito-issued token | sign-in route in the app | account with role `buyer` from our database |
| webhook | `Stripe-Signature` header, no bearer | Stripe | Stripe only |

Cognito is identity only. Roles, seats and sessions live in our database. A missing, malformed or expired token is `unauthorized` (401, with `WWW-Authenticate`). A valid token of the wrong class is `forbidden` (403). A session token is stored hashed.

### Public routes

All `GET`, no token, no idempotency. The slice holds ten public routes: P1, P2, P3, P4, P6, P7, P8, P9, P10 and P11.

| # | Method and path | Response (200) | Problems | Slice |
|---|---|---|---|---|
| P1 | `GET /v1/health` | `{ requestId, status: 'ok' }` | validation-error, internal-error | yes |
| P2 | `GET /v1/health/db` | `{ requestId, status: 'ok', checkedAt }` | validation-error, dependency-unavailable, internal-error | yes |
| P3 | `GET /v1/status` | `StatusResponse` | validation-error, rate-limited, internal-error | yes |
| P4 | `GET /v1/openapi.json` | the committed document, verbatim | validation-error, internal-error | yes |
| P5 | `GET /v1/docs` | HTML page for the document (`text/html`) | validation-error, internal-error | PLANNED |
| P6 | `GET /v1/arenas` | `ArenaListResponse` | validation-error, rate-limited, internal-error | yes |
| P7 | `GET /v1/rounds/{roundId}` | `RoundCardResponse` | validation-error, not-found, rate-limited, internal-error | yes |
| P8 | `GET /v1/verdicts` | `VerdictListResponse` (complete rounds only) | validation-error, not-found, rate-limited, internal-error | yes |
| P9 | `GET /v1/rounds/{roundId}/verdict` | `VerdictResponse` | validation-error, not-found, rate-limited, internal-error | yes |
| P10 | `GET /v1/exports/{releaseId}` | `ExportManifestResponse` | not-found, validation-error, rate-limited, internal-error | yes |
| P11 | `GET /v1/exports/{releaseId}/{fileName}` | file bytes, allowlisted names only, served verbatim: `manifest.json` is `application/json` with an open object schema (`ExportManifestFile`), the six `.csv` files are `text/csv` | not-found, validation-error, rate-limited, internal-error | yes |
| P12 | `GET /v1/task-sets/{taskSetId}/commitments` | `TaskCommitmentsResponse` | validation-error, not-found, rate-limited, internal-error | PLANNED |

Query and path parameters are strict. An unknown query parameter is `validation-error`. Every route that declares a strict request part (params, query, headers or body) lists `validation-error`, including routes with an empty strict query.

P2 runs one cheap read against the database. A failure is `dependency-unavailable` (503) with `dependency: 'database'`. It reads no round data and returns nothing but the status and the check time.

```ts
// P3 status. Every row carries an evidence string. null means "no data from the source", never a placeholder zero.
const Evidence = z.string().min(1);  // names the source: a ledger table, a generated fact file, with its query or file name
export const StatusResponse = response({
  modelBudget:   z.object({ usedUsd: z.number().nonnegative().nullable(), capUsd: z.number().positive(), evidence: Evidence }),
  runsCompleted: z.object({ count: z.number().int().nonnegative().nullable(), evidence: Evidence }),
  lastBatchAt:   z.object({ at: IsoTimeSchema.nullable(), evidence: Evidence }),
});
// capUsd comes from the runner's budget configuration (the steering sets one lifetime cap of 50 US dollars).
// usedUsd comes from the budget ledger. Neither is a client constant.

// P6 arena list. Public fields only. Arena content comes from each arena's config through the database.
export const ArenaListResponse = response({
  arenas: z.array(z.object({
    arenaId: IdSchema,
    name: z.string().min(1),
    summary: z.string(),
    currentRoundId: IdSchema.nullable(),
    seeded: z.boolean(),               // true when the arena row was created by seeding; seeding creates zero votes
  })),
});

// P7 round card. No tally, no seat counts: nothing here moves while the round is open.
export const RoundCardResponse = response({
  roundId: IdSchema,
  arenaId: IdSchema,
  plan: RoundPlanSchema,
  deadlineAt: IsoTimeSchema,           // the Round_Deadline
  envelopeHash: HashSchema,            // what the envelope holds: pre-registration spec (open question)
  taskSetHash: HashSchema,
  seedCommitment: HashSchema,          // the seed itself is never on the card
  state: RoundStatusSchema,            // 'open' shows as "not enough votes yet"; it is a state, not a loss
  seeded: z.boolean(),                 // true when the round row was created by seeding; a seeded round holds zero votes
});

// P8 verdict list
export const VerdictListResponse = response({
  items: z.array(z.object({ roundId: IdSchema, arenaId: IdSchema })),
  nextCursor: z.string().nullable(),
});

// P10 export manifest and P11 file names
export const EXPORT_FILE_NAMES = [
  'manifest.json', 'rounds.csv', 'evaluations.csv', 'tasks.csv', 'seats.csv', 'ballots.csv', 'voters.csv',
] as const;
export const ExportParams = request({
  releaseId: z.string().min(1).max(64).regex(/^[A-Za-z0-9._-]+$/),   // no path separators
  fileName: z.enum(EXPORT_FILE_NAMES),                                  // allowlist, never a free path
});
export const ExportManifestResponse = response({
  releaseId: z.string(),
  files: z.array(z.object({ fileName: z.enum(EXPORT_FILE_NAMES), contentType: z.string() })),
});

// P12 task commitments: hashes only. Never a body. PLANNED.
export const TaskCommitmentsResponse = response({
  taskSetId: IdSchema,
  commitments: z.array(TaskCommitmentSchema),
  retired: z.boolean(),                // from the engine's isRetired(taskSet, hash)
});
```

Public does not mean unblinded. P7, P9, P10 and P11 reveal nothing about an open round. P9 returns nothing unless the round is `complete`.

Export files: P10 lists the files of one release and P11 serves one allowlisted name. The names are `manifest.json`, `rounds.csv`, `evaluations.csv`, `tasks.csv`, `seats.csv`, `ballots.csv` and `voters.csv`. Exports hold only what the database holds, so an empty database gives files with no data rows, and no export implies a seeded vote. The export files never contain sealed task text for a task set that is not retired. `tasks.csv` holds task ids and commitments, and a body only for a retired set. The column content of each file belongs to the export spec (open question). P11 declares each file by its real media type and serves the stored bytes verbatim: `manifest.json` is `application/json` with the open object schema `ExportManifestFile` (no member is invented, because the export spec owns them), and the six `.csv` files are `text/csv`. The server never re-serializes a file, so a client that hashes it reads the raw body bytes. Verdict recompute does not depend on export files, because the verdict route carries the rating recompute data.

### Verdict shape

The verdict is computed once, when the round is complete, by the rating engine's `serializeRatingVerdict`. The server stores the resulting bytes and serves them unchanged. The server never recomputes on read. The rating types it is built from (`RatingResult`, `RatingRecord`, `AttemptEntry`, `RatingInput`, `serializeRatingVerdict`, `recomputeRatingVerdict`) are in the `engine/rating-engine` branch design. See "Rating names" for what can be proven before the merge.

```ts
export const RatingResultSchema = z.enum(['workflow', 'baseline', 'tie']);

export const VerdictResponse = response({
  roundId: IdSchema,
  arenaId: IdSchema,
  roundStatus: z.literal('complete'),
  ratingVerdictText: z.string().min(1),   // the exact text serializeRatingVerdict wrote, decoded from its UTF-8 bytes
  recompute: z.object({                   // RatingInput minus the hash function
    plan: RoundPlanSchema,
    workflowIds: z.array(IdSchema),
    taskIds: z.array(IdSchema),
    records: z.array(z.object({ taskId: IdSchema, workflowId: IdSchema, result: RatingResultSchema })), // one per counted ballot of the complete round
    attempts: z.array(z.object({ workflowId: IdSchema, attemptNumber: z.union([z.literal(1), z.literal(2)]) })),
    resampleCount: z.number().int().positive(),   // the value actually used, always present
    seed: z.string().min(1),              // revealed only with the verdict, never on the round card
    seedCommitment: HashSchema,
  }),
});
```

How a browser verifies: it runs `recomputeRatingVerdict` on `recompute` plus its own hash function (SHA-256), encodes nothing else, and compares the result bytes with `new TextEncoder().encode(ratingVerdictText)`. A match means the served verdict is what the recorded inputs produce. `serializeRatingVerdict` writes compact JSON in a fixed field order, UTF-8, with no whitespace and no BOM, so the text decodes and re-encodes to the same bytes.

Why the verdict names workflows and carries per-ballot records: the verdict is a public, post-completion document about workflows, and it exists only for a `complete` round. `records` carry a workflow id, a task id and a workflow-or-baseline result. They never carry a pair id, a ballot token, a seat id or a choice side (`left` or `right`). The server translates `left` and `right` to `workflow` and `baseline` with the private mapping before it stores the records. The verdict has no tally. It is in the public class and outside the blinded-class scan. It is the only slice response that names workflows, and it is reachable only when `roundStatus === 'complete'`.

### Voter routes

All under a `voter` session. The session fixes the study identity. A voter never sends a seat id.

| # | Method and path | Request (strict) | Response | Problems | Idempotency | Slice |
|---|---|---|---|---|---|---|
| V1 | `POST /v1/invitations/redeem` | `{ invitationCode }` | `RedeemResponse` | validation-error, not-found, rate-limited, internal-error | none: the invitation is single-use | yes |
| V2 | `POST /v1/rounds/{roundId}/seat` | `{}` | `SeatResponse` | unauthorized, forbidden, validation-error, not-found, idempotency-key-reused, conflict-round-state, rate-limited, internal-error | `Idempotency-Key` required | yes |
| V3 | `GET /v1/rounds/{roundId}/seat/next-pair` | none | `NextPairResponse` | unauthorized, forbidden, validation-error, not-found, conflict-round-state, rate-limited, internal-error | none: repeated reads return the same pair and token until it is answered | yes |
| V4 | `POST /v1/rounds/{roundId}/ballots` | `VoterBallotSubmission` | `BallotRecordedResponse` | unauthorized, forbidden, validation-error, not-found, conflict-round-state, rate-limited, internal-error | none: the `ballotToken` is the idempotency key | yes |
| V5 | `GET /v1/rounds/{roundId}/seat/progress` | none | `SeatProgressResponse` | unauthorized, forbidden, validation-error, not-found, rate-limited, internal-error | none | yes |

```ts
export const RedeemBody = request({ invitationCode: z.string().min(1).max(256) });
export const RedeemResponse = response({
  sessionToken: z.string().min(1),
  expiresAt: IsoTimeSchema,
  role: z.enum(['voter', 'judge']),   // a judge-class invitation yields a judge session through this same route
});

export const SeatProgress = z.object({
  status: z.enum(['open', 'finished', 'expired']),  // engine 'filled' and 'excluded' both read 'finished'; 'released' reads 'expired'
  castCount: z.number().int().nonnegative(),
  ballotCount: z.number().int().positive(),         // the round plan's ballotsPerSeat for this seat
  deadlineAt: IsoTimeSchema,                        // the Seat_Deadline
});
export const SeatResponse = response({ seat: SeatProgress });
export const SeatProgressResponse = response({ seat: SeatProgress });

export const NextPairResponse = z.discriminatedUnion('status', [
  response({ status: z.literal('pair'), pair: PairViewSchema, ballotToken: z.string().min(1) }),
  response({ status: z.literal('seat-done') }),
]);

export const BallotRecordedResponse = response({ recorded: z.literal(true) });
```

Design decisions for the voter class:

- **Why `finished` hides exclusion.** An engine seat can be `excluded` by an exclusion rule. Telling the voter would let a voter learn and game the rule. The seat reads `finished`. `released` reads `expired` because the voter needs to know time ran out.
- **Ballot token.** The engine's `PairView` has no token field and is fixed at five fields. The server issues one token per pair, stores it with the pair's private mapping, and returns it beside the `PairView` in the `pair` branch. Repeated `next-pair` reads return the same pair and the same token until that pair is answered.
- **Seat deadline.** The seat deadline is a per-arena configured duration, default 48 hours after the seat is assigned, and never later than the round deadline: `seatDeadline = min(assignedAt + arenaSeatDuration, roundDeadline)`. The server builds it when it calls `requestSeat`. It is never read from a client.
- **No tally anywhere.** `seat-done`, `BallotRecordedResponse` and `SeatProgress` hold no tally, no choice count, no win count and no per-workflow count. `castCount` and `ballotCount` count the voter's own ballots only. The ballot response is identical whatever `choice` was sent. A counted voter never gets a per-ballot reveal, so `BallotRecordedResponse` has no reveal member and never will.
- **Ballot handling.** The handler resolves `pairId` to the server-held private mapping for this seat. A pair that is unknown or belongs to another seat gives `not-found`. The handler builds the engine `Ballot` itself (`seatId` from the session, `workflowId` and `taskId` from the mapping, `evidenceClass: 'counted'`) and calls `recordSeatBallot`. After the last scheduled ballot it calls `closeSeat`. A retry with the same token and the same content returns `recorded: true` again (the engine's idempotent retry). The same token with a different choice, or with a different pair, seat, task, workflow or evidence class, is the engine's `ConflictError` and gives `conflict-round-state`.
- **Ballot idempotency.** The steering line is: "A ballot takes no Idempotency-Key header. Its ballotToken is the idempotency key." V4 therefore takes no `Idempotency-Key` header, and the schema does not declare one. The engine already makes a retry by token safe.
- **Redeem and abuse.** An unknown, used or expired code all give the same `not-found` body, so a code cannot be probed. Redeem is rate limited per source. The code is never logged.
- **Lost session.** A network loss after a successful redeem loses the session token, and a second redeem fails. Recovery is PLANNED: a founder re-issues an invitation. This spec adds no route for it.

### Practice routes (PLANNED, later spec)

Practice is not in the slice. It sits in a later `practice` spec because it needs things the slice does not have: a retired task set (the engine's `buildPracticePair` accepts only a retired set), a bot-check provider for guests, and practice ballot storage. Practice ballots never change a listing: they carry evidence class `guest` or `judge`, and `selectVerdictBallots` takes counted ballots of filled seats only.

| # | Method and path | Caller | Request (strict) | Response | Problems | Idempotency |
|---|---|---|---|---|---|---|
| X1 | `POST /v1/practice/guest-sessions` | public (bot-check token) | `{ botCheckToken }` | `RedeemResponse`-like with `role: 'guest'` | validation-error, forbidden, rate-limited, internal-error | none |
| X2 | judge session | via V1 with a judge-class invitation | | | | |
| X3 | `GET /v1/practice/pairs/next` | guest, judge | none | `NextPracticePairResponse` (`PairView` and `ballotToken`) | unauthorized, forbidden, not-found, rate-limited, internal-error | none |
| X4 | `POST /v1/practice/ballots` | guest, judge | `VoterBallotSubmission` | `PracticeBallotResponse` | unauthorized, forbidden, validation-error, not-found, conflict-round-state, rate-limited, internal-error | `ballotToken` |

The steering allows a narrow reveal. A practice response may show which output was the workflow's, but only for a practice pair from a retired task set, and only after that practice ballot is recorded. Sketch (PLANNED, practice spec):

```ts
export const PracticeBallotResponse = response({
  recorded: z.literal(true),
  reveal: z.object({ workflowOutputId: z.string().min(1) }),   // the id of the output that was the workflow's, nothing else
}).meta({ id: 'PracticeBallotResponse' });
```

The reveal names the output id only. It holds no workflow id, creator or model name. It is returned only by X4, only after the ballot is recorded, and only for a pair built by `buildPracticePair` from a retired set. The counted ballot response (V4) never has a reveal. Judges never pay and a judge session needs no payment route. Practice ballot storage (the engine `Ballot` requires a `seatId`) is decided in the practice spec.

### Creator routes (PLANNED, later spec: auth/account and model runs)

| # | Method and path | Request (strict) | Response | Problems | Idempotency |
|---|---|---|---|---|---|
| C1 | `POST /v1/workflows` | `{ name, description? }` | `WorkflowResponse` | unauthorized, forbidden, validation-error, idempotency-key-reused, rate-limited, internal-error | `Idempotency-Key` optional (honoured when sent) |
| C2 | `POST /v1/workflows/{workflowId}/versions` | `{ definition }` (shape pinned by the runner spec) | `WorkflowVersionResponse` | unauthorized, forbidden, not-found, validation-error, idempotency-key-reused, rate-limited, internal-error | optional |
| C3 | `POST /v1/workflows/{workflowId}/versions/{versionId}/evaluations` | `{ arenaId }` | 202 `EvaluationResponse` | unauthorized, forbidden, not-found, validation-error, idempotency-key-reused, budget-exhausted, service-paused, rate-limited, upstream-model-error, internal-error | `Idempotency-Key` required |
| C4 | `GET /v1/evaluations/{evaluationId}` | none | `EvaluationResponse` (state only) | unauthorized, forbidden, not-found, rate-limited, internal-error | none |
| C5 | `GET /v1/evaluations/{evaluationId}/outputs` | none | `EvaluationOutputsResponse` | unauthorized, forbidden, not-found, evaluation-not-ready, rate-limited, internal-error | none |

C5 passes every output through `redactForCreator(taskSets, output, hash)` with the sealed bodies of each task set that is not retired. The engine fails closed. Both `sealed-bodies-missing` and `redaction-incomplete` return `internal-error` and the output is never sent. No creator-facing route returns a task body of a set that is not retired. Sealed bodies never enter the repo; the API receives them at run time from the parameter store or the database and never logs them.

### Buyer routes (PLANNED, later specs: payments and model runs)

| # | Method and path | Request (strict) | Response | Problems | Idempotency |
|---|---|---|---|---|---|
| B1 | `GET /v1/listings` | query: cursor, limit | `ListingListResponse` | unauthorized, forbidden, validation-error, rate-limited, internal-error | none |
| B2 | `GET /v1/listings/{listingId}` | none | `ListingResponse` (every number from the database) | unauthorized, forbidden, not-found, rate-limited, internal-error | none |
| B3 | `POST /v1/checkout-sessions` | `{ packId }` | `CheckoutSessionResponse` (Stripe test mode URL) | unauthorized, forbidden, validation-error, idempotency-key-reused, rate-limited, internal-error | `Idempotency-Key` required |
| B4 | `GET /v1/me/credits` | none | `CreditsResponse` (from the append-only ledger) | unauthorized, forbidden, rate-limited, internal-error | none |
| B5 | `POST /v1/runs` | `{ listingId, input }` | 202 `RunResponse` | unauthorized, forbidden, not-found, validation-error, idempotency-key-reused, insufficient-credits, budget-exhausted, service-paused, model-refused, upstream-model-error, rate-limited, internal-error | `Idempotency-Key` required |
| B6 | `GET /v1/runs/{runId}` | none | `RunResponse` | unauthorized, forbidden, not-found, rate-limited, internal-error | none |

Only winners can be bought. B5 on a listing that does not exist (including a workflow that lost, which has no listing) is `not-found`. B5 returns `insufficient-credits` when the buyer's ledger balance cannot cover the run. B3 never returns it. Buyer-side shapes (price fields, pack ids, run input) are pinned by the payments and runner specs. Listing and credit numbers come from the database, never from a client constant.

### Webhook route (PLANNED, later spec: payments)

| # | Method and path | Caller | Request | Response | Problems | Idempotency |
|---|---|---|---|---|---|---|
| W1 | `POST /v1/webhooks/stripe` | Stripe | raw body with `Stripe-Signature` | `{ requestId, received: true, duplicate: boolean }` | unauthorized (bad signature), validation-error, internal-error | Stripe event id under a unique constraint |

The handler verifies the signature over the raw bytes first, with a timestamp tolerance of 300 seconds, and only then parses the body. This route is the one documented exception to the strict-request rule: Stripe adds fields, so the body is read with a loose schema of only the members the handler uses. Our own request bodies stay strict. A repeated event id returns 200 with `duplicate: true` and applies no second effect. Stripe runs in test mode only, and a live key is never written anywhere.

### Idempotency storage

Applies to every route above marked `Idempotency-Key` required or optional (when sent).

```ts
// stored by core/packages/db; shape only, the migration belongs to the db spec
interface IdempotencyRecord {
  actorId: string;          // session or account id; keys are scoped per actor
  key: string;              // header value, 1 to 128 printable ASCII characters (0x21 to 0x7E)
  routeId: string;          // method and path template
  requestHash: string;      // hash of the canonical request body and path parameters
  state: 'in-flight' | 'done';
  responseStatus: number | null;
  responseBody: unknown | null;  // the stored success body; never a voter's blinded data beyond what the route returned
  createdAt: number;
}
// UNIQUE (actorId, key) via a unique index created ASYNC, in its own transaction
// Records are kept 30 days, then deleted in batches of at most 3,000 rows per write transaction.
```

Rules:
- A first request inserts `in-flight` under the unique constraint, runs the handler, then stores the response. The insert and the effect commit together when they share a database; otherwise the effect carries the same key.
- Same key, same hash, state `done`: return the stored response, with a fresh `requestId` and the header `Idempotent-Replay: true`. No second effect.
- Same key, different hash: `idempotency-key-reused` (409) with `reason: 'different-body'`.
- Same key while the first call is still `in-flight`: `idempotency-key-reused` with `reason: 'in-flight'`.
- A missing required key, or a key outside 1 to 128 printable ASCII characters, is `validation-error` with pointer `#/headers/Idempotency-Key`.
- After 30 days a record is gone, so a reused key after that is a new request.

## Problem Types

Base members on every problem: `type`, `title`, `status`, `detail`, `instance`, `requestId`. Extension members are named per type.

| name | type URI | status | Extensions | Headers | Returned by | Slice |
|---|---|---|---|---|---|---|
| validation-error | `/v1/problems/validation-error` | 422 | `errors: { detail, pointer }[]` | | every route with a request (strict params, body, headers) | used |
| unauthorized | `/v1/problems/unauthorized` | 401 | none | `WWW-Authenticate` | V2 to V5, W1 (bad signature), all creator, buyer and practice routes | used |
| forbidden | `/v1/problems/forbidden` | 403 | none | | V2 to V5 (wrong class), X1 (bot-check failed), creator and buyer routes | used |
| not-found | `/v1/problems/not-found` | 404 | none | | P7 to P11, V1 to V5, X3, X4, C2 to C5, B2, B5, B6 | used |
| idempotency-key-reused | `/v1/problems/idempotency-key-reused` | 409 | `reason: 'different-body' \| 'in-flight'` | | V2, C1 to C3, B3, B5 | used |
| conflict-round-state | `/v1/problems/conflict-round-state` | 409 | `engineCode`, `reason` (see below), never an id | | V2, V3, V4, X4 | used |
| evaluation-not-ready | `/v1/problems/evaluation-not-ready` | 409 | `evaluationState` (enum pinned by the runner spec) | | C5 | reserved until creator spec |
| rate-limited | `/v1/problems/rate-limited` | 429 | `retryAfterSeconds: int` | `Retry-After` | every route | used |
| budget-exhausted | `/v1/problems/budget-exhausted` | 402 | `scope: 'model-spend'` | | C3, B5 | reserved until model-runs spec |
| insufficient-credits | `/v1/problems/insufficient-credits` | 402 | none (never the balance) | | B5 | reserved until payments spec |
| model-refused | `/v1/problems/model-refused` | 422 | none (never the prompt or the refusal text) | | B5 | reserved until model-runs spec |
| upstream-model-error | `/v1/problems/upstream-model-error` | 502 | `retryable: boolean` | | C3, B5 | reserved until model-runs spec |
| service-paused | `/v1/problems/service-paused` | 503 | `scope: 'model-runs'` | `Retry-After` optional | C3, B5 and any later route that starts expensive work | reserved until model-runs spec |
| dependency-unavailable | `/v1/problems/dependency-unavailable` | 503 | `dependency: 'database'` | | P2 | used |
| internal-error | `/v1/problems/internal-error` | 500 | none | | every route | used |

Decisions:

- **budget-exhausted is 402, not 429.** The model spend cap (one lifetime cap across all environments) is spent. Waiting does not clear it, so a status that invites a retry is wrong. 429 is reserved for `rate-limited`, which always carries `Retry-After` and means "retry after N seconds". 402 means "the resource needed is used up"; clients must not retry automatically, and there is no `Retry-After`.
- **insufficient-credits is also 402, and distinct.** It means this buyer's ledger balance cannot cover the run. `budget-exhausted` means the operator's spend cap is used up. Their `type` URIs differ, so a client can tell them apart. `insufficient-credits` carries no extension, so it never exposes the balance.
- **service-paused is 503.** It means the operator switched expensive work off. It differs from `budget-exhausted` (the cap) and `rate-limited` (the caller's pace). Read routes keep working while it is on. The pause flag is read by the expensive routes only (C3, B5); no vote-slice route reads it.
- **conflict-round-state reasons.** `reason` is one of: `no-seat-available`, `seat-not-assigned`, `seat-not-open`, `seat-not-closed`, `workflow-cap-reached`, `task-already-shown`, `not-in-seat-schedule`, `round-complete`, `round-closed`, `identity-already-seated`, `token-recorded-with-different-choice`, `token-recorded-with-different-record`. The last two are the engine's `ConflictError` reasons, read from `ballots.ts`. Each reason is a fixed string. No id, token or choice ever appears.
- A relative `type` URI is part of the contract once released. Changing it is a breaking change.

### Engine error mapping

One function, `toProblem(error: EngineError, ctx)`, maps every engine error. It reads `code` and one selector only. The selector is `details.reason`, except for `VerdictGateError`, where it is `details.status`. It never copies `message` or other `details` values into the body.

| EngineErrorCode | Selector (from engine) | Problem | Notes |
|---|---|---|---|
| PlanError | any, from a request body | validation-error 422 | pointer is the field name, no value |
| PlanError | any, from stored or configured plan | internal-error 500 | server fault |
| ValidationError | `state/state-not-frozen` | internal-error 500 | a state the engine did not build: server bug |
| ValidationError | exactly one of these (field, reason) pairs a client request can cause: `choice` with `missing` or `unknown`, `ballotToken` with `missing` or `invalid`, `pairId` with `missing` or `invalid` | validation-error 422 | pointer is the field name only, no value. Read from `recordBallot` and `translate` in the engine |
| ValidationError | any server-owned field (`seatDeadline`, `roundDeadline`, `studyIdentity`, `now`, `seatId`, `taskId`, `workflowId`, `evidenceClass`, `mapping`, `state`, the pair view, the id source), or any (field, reason) pair not listed above, or a missing field or reason | internal-error 500 | log selector `unlisted` (or `absent` when the field or reason is missing), never the field or reason as given, because they can come from malformed data. An unlisted pair is a server bug or a new engine reason, never a 422 |
| SeatError | `seat-not-found` | not-found 404 | |
| SeatError | `no-seat-available`, `seat-not-assigned`, `seat-not-open`, `seat-not-closed`, `workflow-cap-reached`, `task-already-shown`, `not-in-seat-schedule`, `round-complete`, `round-closed`, `identity-already-seated` | conflict-round-state 409 | `engineCode: 'SeatError'`, `reason` as is. `round-complete` and `round-closed` carry details field `round`, which is not copied |
| SeatError | `seat-not-released`, `already-replaced`, `seat-id-taken` | internal-error 500 | replacement runs server-side, so a voter request cannot cause these |
| SeatError | any reason not in this table | internal-error 500 | the rule for an unknown reason |
| ConflictError | `token-recorded-with-different-choice` (field `choice`) | conflict-round-state 409 | `engineCode: 'ConflictError'`, `reason` as is |
| ConflictError | `token-recorded-with-different-record` (field `ballotToken`) | conflict-round-state 409 | `engineCode: 'ConflictError'`, `reason` as is |
| ConflictError | any reason not in this table | internal-error 500 | |
| ExclusionError | `seat-not-found`, `round-complete`, `round-closed`, `reason-not-in-frozen-list` | internal-error 500 | exclusion runs server-side only, never from a voter request |
| ExclusionError | any other reason | internal-error 500 | |
| VerdictGateError | details `status` is `open` or `closed`, on P9 and P8 | not-found 404 | details are `{ status }` only, no reason. Same body as an unknown round |
| VerdictGateError | any, on any other route | internal-error 500 | |
| HeldOutError | `sealed-bodies-missing` | internal-error 500 | fail closed, no output |
| HeldOutError | `sealed-bodies-mismatch` | internal-error 500 | fail closed, no output |
| HeldOutError | `redaction-incomplete` | internal-error 500 | fail closed, no output |
| HeldOutError | `task-set-not-retired` | not-found 404 | same body as `task-not-in-set`, so a set that is not retired does not say whether it holds the task |
| HeldOutError | `task-not-in-set` | not-found 404 | same body as above |
| RatingInputError | any (details `{ field, reason }`) | internal-error 500 | added by the post-merge task. The server builds the input from stored data, so a failure is a server fault |
| SeedCommitmentError | any (details `{ field, reason }`) | internal-error 500 | added by the post-merge task, same reason |

The mapping is total over `ENGINE_ERROR_CODES`. An unknown future code, and a known code with a selector not in the table, map to `internal-error`. A test fails when a code is added without a row. The two rating rows are added by the same post-merge task that adds the rating type tests, because the codes do not exist in the engine until `engine/rating-engine` merges.

The logged selector is always a fixed value: the matched row's own selector, `unlisted` for a selector or (field, reason) pair no row lists, `absent` when there is none, or `*` for a code whose rows match any selector. A selector the table does not list is never logged as given, on any code.

Problem bodies never carry a task body, a pair or workflow id, a ballot token, a seat id, a choice, a prompt or any other blinded data. `detail` is a fixed template per type and reason. The `errors[].pointer` field names a location, never a value.

## Blinding at the boundary

Blinded classes are voter, judge and guest (and practice routes). Public responses carry nothing about an open round. The creator and buyer classes see their own data only.

Forbidden in every voter, judge and guest response and in every problem body: an arm, a workflow id or version, a creator, a model name, a baseline flag, a side label, a RoundState, another voter's ballot token or seat id, and any link from a pair to its workflow. This design also forbids `seatId` and `taskId` outright in those responses, and the tally keys `left`, `right`, `tie`, `workflowWins`, `baselineWins`, `total`, `perWorkflow`, `perTask`.

| Schema (blinded class) | Allowed keys (exact allowlist) | Forbidden | How a test proves absence |
|---|---|---|---|
| `PairView` | `pairId`, `leftOutputId`, `rightOutputId`, `leftOutput`, `rightOutput` | everything else | strict schema; key-set equality with the engine type; recursive schema key scan |
| `NextPairResponse` (both branches) | `requestId`, `status`, `pair`, `ballotToken` | arm, workflow, task, seat, side, model, creator, baseline, mapping | `collectSchemaKeys` over each union branch, checked against the allowlist and the denylist |
| `BallotRecordedResponse` | `requestId`, `recorded` | tally keys, choice, any id, any reveal | same scan; plus identical body for every choice |
| `SeatResponse`, `SeatProgressResponse` | `requestId`, `seat.status`, `seat.castCount`, `seat.ballotCount`, `seat.deadlineAt` | `left`, `right`, `tie`, `workflowWins`, `baselineWins`, `total`, `perWorkflow`, `perTask`, seat ids | same scan; plus tally-key list |
| `RedeemResponse` | `requestId`, `sessionToken`, `expiresAt`, `role` | study identity id, seat id | same scan |
| `ProblemBaseSchema` and every extension | base members and the extension members of the table | all of the above | scan of each registered problem schema |
| `PracticeBallotResponse` (PLANNED, practice spec) | `requestId`, `recorded`, `reveal.workflowOutputId` | everything else forbidden above | own allowlist; the one documented exception, see below |

The single exception: the forbidden pattern `/workflow/i` would match `workflowOutputId`. The practice allowlist therefore names that exact key as the one exception, for the `PracticeBallotResponse` schema only, through `KEY_EXCEPTIONS`. No other key and no other schema gets an exception. A test proves that `workflowOutputId` is still forbidden in every other blinded schema, and that no other key in `PracticeBallotResponse` matches a forbidden pattern. The counted ballot response (V4) never has a reveal.

Three layers prove it:

1. **Schema scan.** `collectSchemaKeys(schema)` converts each blinded response schema with `z.toJSONSchema(schema, { io: 'output' })` and walks `properties`, `items`, `anyOf`, `oneOf`, `allOf`, `$ref` and `$defs`. It asserts the key set is a subset of the allowlist and that no key matches `FORBIDDEN_KEY_PATTERNS`, apart from the exception above. A new schema in a blinded route that has no allowlist entry fails the test.
2. **Live response scan.** Integration tests seed sentinel workflow ids, creator names, model names and task ids, call each blinded route, and assert that `findForbiddenKeys` returns none and that no sentinel string appears in the serialized body, outside the two output text fields of `PairView`.
3. **Runtime guard.** In every environment, the API runs `findForbiddenKeys` on each blinded-class JSON body before sending. A hit returns `internal-error`, logs the key path only, and sends nothing of the body.

The verdict, round card, arena list, status, export and commitment routes are public, not blinded-class. They are safe only because they release nothing about an open round, and P9, P10 and P11 refuse a round that is not complete. The verdict names workflows and per-ballot records of workflow-or-baseline results by design (see "Verdict shape"), and carries no pair id, ballot token, seat id or choice side.

## Strict request handling

- Request bodies and query objects use `z.strictObject`. In the OpenAPI 3.1 output they appear with `additionalProperties: false`. A test fails on any request schema without it. Unknown fields give `validation-error` 422. They are never ignored.
- Malformed JSON, a wrong content type, a missing body and a bad path parameter also give `validation-error` 422 with `errors[].pointer` set to a JSON pointer (`""` for the whole body).
- The `@hono/zod-openapi` default validation hook is replaced by one `defaultHook` that builds the problem. No route formats its own validation error.
- Response objects are not strict, so a field can be added within `/v1`. The two exceptions are `PairView` and `VoterBallotSubmission`, which the engine fixes.
- Headers: unknown headers are ignored, because proxies add them. Only declared headers (`Authorization`, `Idempotency-Key`, `Stripe-Signature`) are validated.
- The webhook route is the one exception (see W1).

## Time and order

- `now` for every round operation is the server's own receive time, read once in middleware step 1 as epoch milliseconds. The API never uses a client time stamp or a queued-event stamp.
- `now` never goes backwards within a round. The handler uses `max(receiveTime, round.lastNow)` and stores the result in the round row.
- Before each round operation (`requestSeat`, `recordSeatBallot`, `closeSeat`, `roundStatus`, the next-pair read), the handler loads the round state with `restoreRoundState`, calls `advance(state, now)` and stores the state it returns. It does this even when the operation that follows is refused. A refused operation returns only an error, and would otherwise drop the close that `advance` applied.
- The load, `advance`, the operation and the store run in one database transaction, retried on serialization errors with the db package's retry helper, for up to 5 attempts. After the fifth failed attempt the response is `internal-error`. A conflicting concurrent write gives a retry, never a lost update.
- Verdict reads (P9) call `roundStatus(state, now)` after `advance`. A round that is `open` or `closed` has no verdict. `closed` is not `complete`. The verdict bytes are computed once, when the round first reads `complete`, stored, and served unchanged.

## Held-out tasks

- No route returns a task body of a task set that is not retired. The only route that names a task set is P12 (PLANNED), and it returns `TaskCommitment` values (task id and hash) and a `retired` flag. It never returns a body. The export file `tasks.csv` follows the same rule (see "Public routes").
- Creator-facing responses (C4, C5) pass through `redactForCreator` with the set's sealed bodies. A result of `HeldOutError` is `internal-error`, and nothing of the output is sent.
- Voter and practice responses never carry a task body. A practice pair is built only for a retired set by `buildPracticePair`, which returns `task-set-not-retired` or `task-not-in-set` as `not-found`.
- Sealed task text never goes in this repo or in a log. Only commitments do.

## Logs

- Logs are structured. A logger wrapper emits from an allowlist: `requestId`, route id, method, status, problem type, engine code and reason, duration, caller class, and a hashed subject id.
- Logs never hold a prompt, a key, a task body, an email or an invitation code. They also never hold an `Authorization` value, a session token, a `Stripe-Signature`, a ballot `choice` or a pair id.
- Request and response bodies are not logged. Fields not on the allowlist are dropped, not masked.
- A test feeds sentinel values through every slice route and asserts none appears in captured log output.

## Versioning

- Every route is under `/v1`. Inside `/v1`, changes are additive only: a new route, a new optional request field, a new response field, a new enum value on a response that clients treat as open.
- A removed field, a renamed field, a newly required field, a narrowed type or a changed problem `type` or `status` needs `/v2`.
- A breaking change is announced first. Its commit subject starts with `CONTRACT:`.
- `openapi.json` is regenerated by the script and committed. CI runs the generator, then `git diff --exit-code core/packages/contract/openapi.json`, with no pipe on the exit path.
- Generation is deterministic: sorted keys, two-space indent, trailing newline, no timestamps, no absolute paths.
- PLANNED: a later CI step compares the base and head documents with the `oasdiff` release binary (a Go tool; the npm package of that name is an empty placeholder and is never used). Its invocation is decided in a later spec.

## Generated client (designed only)

- `core/packages/api-client` is generated by Orval from `core/packages/contract/openapi.json`. It is never edited by hand. Orval is configured to emit TanStack Query hooks and MSW handlers from the same document.
- MSW mocks are for tests and local development only. They are never bundled in a production build, and no judged or user-facing path uses mock data. A build check fails when `msw` appears in a production bundle.
- Status of this item: PLANNED. The slice does not generate a client.

## Algorithmic Pseudocode

### Round operation (shared by V2, V3, V4, V5, P9)

```pascal
ALGORITHM handleRoundOperation(ctx, roundId, operation)
INPUT: ctx (receive time, session, db), roundId, operation (a function of RoundState and now)
OUTPUT: HTTP response body, or a problem

BEGIN
  now ← max(ctx.receiveTime, loadLastNow(roundId))

  RETRY ON serialization error, UP TO 5 ATTEMPTS DO
    BEGIN TRANSACTION
      stored ← loadRoundState(roundId)
      IF stored IS NULL THEN RETURN problem(not-found)

      state ← restoreRoundState(stored)
      IF state IS error THEN RETURN problem(internal-error)

      advanced ← advance(state, now)
      IF advanced IS error THEN RETURN problem(toProblem(advanced.error))

      saveRoundState(roundId, advanced.value, lastNow ← now)        // stored before the operation

      result ← operation(advanced.value, now)
      IF result IS error THEN
        COMMIT                                                       // keeps the close that advance applied
        RETURN problem(toProblem(result.error))
      END IF

      saveRoundState(roundId, result.state, lastNow ← now)
    COMMIT
  END RETRY

  IF attempts exhausted THEN RETURN problem(internal-error)
  RETURN result.body
END
```

**Preconditions:**
- `ctx.receiveTime` is a finite epoch-millisecond number read once at request start.
- The session class is already checked for the route.

**Postconditions:**
- The stored state is never older than the result of `advance(state, now)`, even when the operation is refused.
- `lastNow` is non-decreasing across calls for one round.
- The body holds no engine error `message` or `details` value.

**Loop invariants:** the retry loop re-reads state from the database each pass, so no pass uses a stale state.

### Ballot submit (V4)

```pascal
ALGORITHM submitBallot(ctx, roundId, body)
INPUT: body validated as VoterBallotSubmission (pairId, ballotToken, choice only)
OUTPUT: { recorded: true } or a problem

BEGIN
  mapping ← loadPrivateMapping(body.pairId, ctx.session.seatId)
  IF mapping IS NULL THEN RETURN problem(not-found)          // unknown pair, or a pair of another seat

  ballot ← Ballot(
    ballotToken ← body.ballotToken, pairId ← body.pairId, choice ← body.choice,
    seatId ← ctx.session.seatId, evidenceClass ← 'counted',
    taskId ← mapping.taskId, workflowId ← mapping.workflowId)

  RETURN handleRoundOperation(ctx, roundId, FUNCTION(state, now)
    r ← recordSeatBallot(state, ballot, now)
    IF r IS error THEN RETURN r
    IF allScheduledBallotsCast(r.value, ballot.seatId) THEN
      c ← closeSeat(r.value, ballot.seatId, now)
      IF c IS error THEN RETURN c
      RETURN ok(state ← c.value.state, body ← { recorded: true })
    END IF
    RETURN ok(state ← r.value, body ← { recorded: true })
  END FUNCTION)
END
```

**Preconditions:** the session holds a seat in this round; `body` has exactly three fields.

**Postconditions:**
- The response is `{ requestId, recorded: true }` for every `choice`, with no reveal.
- `workflowId` and `taskId` never leave the server.
- A retry with the same token and content returns the same body and changes nothing.

### Verdict build (once, at completion)

```pascal
ALGORITHM buildVerdictOnce(ctx, roundId)
OUTPUT: stored verdict bytes, or a problem

BEGIN
  IF storedVerdict(roundId) EXISTS THEN RETURN storedVerdict(roundId)       // served unchanged, never recomputed

  req ← requestVerdictInput(state, now)
  IF req IS error THEN RETURN problem(toProblem(req.error))                 // VerdictGateError on a round not complete

  records ← EMPTY
  FOR EACH ballot IN req.record.input.ballots DO
    mapping ← loadPrivateMapping(ballot.pairId, ballot.seatId)
    result ← translate(ballot.choice, mapping)       // left or right becomes workflow or baseline; tie stays tie
    records.add({ taskId ← ballot.taskId, workflowId ← ballot.workflowId, result ← result })
  END FOR

  input ← RatingInput(plan, workflowIds, taskIds, records, attempts, resampleCount, seed, seedCommitment, hash ← sha256)
  bytes ← recomputeRatingVerdict(input)
  IF bytes IS error THEN RETURN problem(toProblem(bytes.error))             // RatingInputError, SeedCommitmentError: server fault
  STORE bytes, input WITH roundId
  RETURN bytes
END
```

**Postconditions:** the stored bytes and the stored recompute input are written together, once. `records` hold no pair id, token, seat id or side.

### Problem mapping

```pascal
ALGORITHM toProblem(error, ctx)
INPUT: EngineError (code, message, details)
OUTPUT: a registered problem

BEGIN
  IF error.code = 'VerdictGateError' THEN
    selector ← IF details.status IS a string THEN details.status ELSE NULL
  ELSE
    selector ← IF details.reason IS a string THEN details.reason ELSE NULL
  END IF

  row ← lookup(MAPPING_TABLE, error.code, selector, ctx.routeId)
  IF row IS NULL THEN
    row ← lookup(MAPPING_TABLE, 'unknown')                          // internal-error
    logged ← IF selector IS NULL THEN 'absent' ELSE 'unlisted'      // never the raw selector
  ELSE
    logged ← row.selector                                           // a fixed table value
  END IF
  log(ctx.requestId, error.code, logged)                            // codes only
  RETURN buildProblem(row.problem, extensionsFrom(row, selector))   // fixed title and detail, no copied values
END
```

**Postconditions:** the result's `type` is in `problems.ts`; no value from `message` or `details` appears in the body.

### OpenAPI generation

```pascal
ALGORITHM generateOpenApi()
BEGIN
  app ← new OpenAPIHono()
  FOR EACH group IN registry.shippedGroups DO
    FOR EACH route IN group.routes DO
      app.openAPIRegistry.registerPath(route)          // no handlers
    END FOR
  END FOR
  doc ← app.getOpenAPI31Document({ openapi: '3.1.0', info: { title, version: 'v1' } })
  text ← stableStringify(doc, indent ← 2) + newline
  WRITE text TO core/packages/contract/openapi.json
END
```

**Postconditions:** two runs produce identical bytes. `registry.shippedGroups` lists only groups that have shipped, so the document names no PLANNED route.

## Slice plan

| Area | First thin vote slice (implemented by this spec's tasks) | Designed now, implemented in later specs |
|---|---|---|
| Public (ten routes) | health (P1), db health (P2), status (P3), OpenAPI document (P4, required by steering), arenas (P6), round card (P7), verdict list and verdict (P8, P9), export manifest and files (P10, P11) | docs page (P5), task commitments (P12): additive, PLANNED |
| Voter (five routes) | redeem (V1), seat (V2), next pair (V3), ballot (V4), seat progress (V5) | none |
| Practice | none | guest session, judge session, practice pair, practice ballot with the narrow reveal (practice spec). Reason: needs a retired task set, a bot-check provider and practice ballot storage |
| Creator | none | workflows, versions, evaluations (auth/account spec, then model-runs spec) |
| Buyer | none | listings, checkout, credits, runs (payments spec, then model-runs spec) |
| Webhook | none | Stripe events (payments spec) |
| Problems | validation-error, unauthorized, forbidden, not-found, idempotency-key-reused, conflict-round-state, rate-limited, dependency-unavailable, internal-error | evaluation-not-ready, budget-exhausted, insufficient-credits, model-refused, upstream-model-error, service-paused: present in `problems.ts` and marked `reserved` |
| Rating names | verdict schemas declared from the rating-engine design | post-merge task: rating type tests and the two rating mapping rows |
| Client | none | Orval client and MSW mocks (PLANNED) |
| Breaking-change check | none | `oasdiff` release binary in CI (PLANNED) |

The slice has no sign-in route, so V2 to V5 rely on the redeem session only. Account-class routes wait for the auth/account spec.

## Correctness Properties

Each property is a fast-check test with `numRuns` of at least 100, tagged `Feature: api-contract, Property N`. Properties 15, 16 and 17 are PLANNED and run only when their routes or dependencies exist.

### Property 1: Every response carries a request id
For every JSON response schema of every shipped route (every status, every union branch) and for every registered problem schema, the output schema has a required `requestId` of at most 128 characters. For non-JSON responses, the route declares the `X-Request-Id` header.

**Validates: Requirements 9.1, 9.2, 9.3**

### Property 2: No blinded-class schema holds a forbidden key
For every voter, judge, guest and problem schema, the key set from `collectSchemaKeys` is a subset of its allowlist and matches no `FORBIDDEN_KEY_PATTERNS`, except that `PracticeBallotResponse` may hold `workflowOutputId` and no other schema may. Fast-check also generates arbitrary JSON values with injected forbidden keys and checks `findForbiddenKeys` finds each one at any depth.

**Validates: Requirements 10.1, 10.2, 10.3, 10.4**

### Property 3: Every request schema refuses unknown fields
For every request body and query schema (webhook excepted), the generated document has `additionalProperties: false`. For any valid generated request plus one extra generated key, the route returns 422 `validation-error` and no side effect occurs.

**Validates: Requirements 6.1, 6.2**

### Property 4: The problem registry is consistent
For all entries in `problems.ts`: `type` URIs are unique, `status` is a valid HTTP status of 400 to 599, and each type is returned by at least one shipped route or has `reserved`. Every problem named by a route exists in the registry. `insufficient-credits` and `budget-exhausted` are distinct entries that share status 402.

**Validates: Requirements 7.2, 7.3, 7.4, 7.5, 7.6**

### Property 5: Generated OpenAPI equals the committed file
Running the generator twice gives identical bytes, and the bytes equal `openapi.json`. The document declares `openapi: 3.1.x`, and every route path starts with `/v1`. The set of method and path pairs in the document equals the set of registered routes.

**Validates: Requirements 2.1, 2.2, 2.3, 3.1**

### Property 6: A ballot request accepts exactly three fields
For any `pairId`, `ballotToken` and `choice` in `left|right|tie`, the three-field object is accepted. For any object that lacks one field, adds any extra key, or has a `choice` outside the enum, the schema rejects it. V4 declares no `Idempotency-Key` header.

**Validates: Requirements 6.1, 10.3, 13.7**

### Property 7: PairView matches the engine and round-trips
For any generated `PairView` with outputs of at most 262,144 characters, `PairViewSchema` accepts it, its key set equals the engine's, and `serializePairView` then `parsePairView` returns an equal value (call signatures read from `blinding.ts` at implementation). A value with a sixth key is rejected, and an output over the bound is rejected.

**Validates: Requirements 3.6, 10.3**

### Property 8: Seat-done, ballot-recorded and progress responses carry no tally, and a ballot response does not depend on the choice
For any generated round state and any choice sequence, the bodies of V3 (`seat-done`), V4 and V5 hold none of `left`, `right`, `tie`, `workflowWins`, `baselineWins`, `total`, `perWorkflow`, `perTask`. For the same state, the V4 body (without `requestId`) is the same for `left`, `right` and `tie`, and holds no `reveal` member.

**Validates: Requirements 10.7, 10.8**

### Property 9: The verdict routes return nothing for a round that is not complete
For any round whose engine status is `open` or `closed`, and for an unknown round id, P9 returns 404 `not-found` with no `recompute` member and no `ratingVerdictText` member, and P8 never lists it. The `VerdictGateError` from the engine maps to the same 404 body as an unknown round.

**Validates: Requirements 10.9, 10.10, 12.7**

### Property 10: Round operations use a non-decreasing server time and store the advanced state
For any sequence of receive times (including times that go backwards) and operations (including refused ones), the `now` values passed to the engine are non-decreasing, and after a refused operation the stored state equals the state `advance` returned. The seat deadline never exceeds the round deadline.

**Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5**

### Property 11: Idempotency
For any key of 1 to 128 printable ASCII characters and any request: a repeat with the same body returns the same response apart from `requestId` and causes one effect. A repeat with a different body returns 409 `idempotency-key-reused` and causes no effect. A key outside the allowed characters or length is a 422 `validation-error`.

**Validates: Requirements 13.2, 13.3, 13.4, 13.5, 13.6**

### Property 12: The engine error mapping is total and leak-free
For every `EngineErrorCode` crossed with every known selector and arbitrary `details` objects holding sentinel strings, `toProblem` returns a registered type, and no sentinel appears in the body. A selector not in the table maps to `internal-error`. An engine code with no mapping row fails a registry test.

**Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5**

### Property 13: No problem body or log line holds blinded or sealed data
For arbitrary requests carrying sentinel pair ids, workflow ids, task bodies, prompts, emails and invitation codes through every shipped route, no problem body and no captured log line contains a sentinel.

**Validates: Requirements 7.7, 11.6, 15.1, 15.2, 15.3, 15.4**

### Property 14: The blinded-class guard blocks a leaking body
For any body that contains a forbidden key at any depth, the response guard returns `internal-error` and sends none of the body.

**Validates: Requirements 10.5, 10.6**

### Property 15: Creator-facing output holds no body of a set that is not retired (PLANNED, creator spec)
For any task set that is not retired, any sealed bodies and any output, C5 either returns an output with no body (matched as the engine does) or `internal-error`. This builds on the engine's own held-out properties and does not repeat them.

**Validates: Requirements 11.1, 11.3, 11.4**

### Property 16: Webhook events apply once (PLANNED, payments spec)
For any event stream with repeated event ids, the ledger effect equals that of the stream with duplicates removed. A bad signature, or a timestamp outside the 300 second tolerance, has no effect.

**Validates: Requirements 16.1, 16.2, 16.3**

### Property 17: Browser verification equals the server bytes (PLANNED until engine/rating-engine merges)
For any generated `recompute` input and the verdict text the server stored for it, the browser-side check (run `recomputeRatingVerdict` with SHA-256, then compare the bytes with `TextEncoder().encode(ratingVerdictText)`) equals the server bytes. A changed record, attempt, seed or resample count gives a different byte string. The verdict records hold no pair id, ballot token, seat id or choice side.

**Validates: Requirements 17.1, 17.2, 17.3, 17.4**

Type-level checks (not properties): each engine-aligned schema's inferred type equals the engine's type. `ENGINE_ERROR_CODES` and `EngineErrorCodeSchema` have equal members. After the rating merge: the three rating type tests listed under "Rating names".

## Error Handling

### Scenario: invalid request
**Condition**: unknown field, bad type, malformed JSON, missing required header.
**Response**: 422 `validation-error` with `errors: [{ detail, pointer }]`. `detail` is a fixed template. No value is echoed.
**Recovery**: the client fixes the request.

### Scenario: no token, bad token, wrong class
**Condition**: missing or expired token (401), valid token for another class (403).
**Response**: `unauthorized` with `WWW-Authenticate`, or `forbidden`.
**Recovery**: redeem again or sign in.

### Scenario: round state refuses a seat or ballot
**Condition**: no seat available, seat not open, round complete or closed, identity already seated, token reused with a different choice or record.
**Response**: 409 `conflict-round-state` with `engineCode` and `reason`.
**Recovery**: the client reads progress or next-pair to learn the seat state (`open`, `finished`, `expired`).

### Scenario: idempotency conflict
**Condition**: same key with a different body, or still in flight.
**Response**: 409 `idempotency-key-reused` with `reason`.
**Recovery**: use a new key, or retry the same request after the first call returns.

### Scenario: rate limit
**Condition**: caller pace above the limit for its class.
**Response**: 429 `rate-limited` with `Retry-After` and `retryAfterSeconds`.
**Recovery**: retry after the delay. Limit values are configuration, not contract.

### Scenario: spend cap, no credits or pause (PLANNED)
**Condition**: the model spend cap is reached (402 `budget-exhausted`), a buyer's balance is too low (402 `insufficient-credits`), or an operator pauses expensive work (503 `service-paused`).
**Response**: the problem. Read routes keep working.
**Recovery**: none by the client for the cap or the pause. A buyer buys a credit pack for `insufficient-credits`. None of these is retried automatically.

### Scenario: database unavailable
**Condition**: the P2 read fails.
**Response**: 503 `dependency-unavailable` with `dependency: 'database'`.
**Recovery**: the caller checks again later.

### Scenario: held-out redaction fails closed
**Condition**: `sealed-bodies-missing`, `sealed-bodies-mismatch` or `redaction-incomplete`.
**Response**: 500 `internal-error`, no output. The reason is logged as a code.
**Recovery**: an operator fixes the sealed-body input.

### Scenario: concurrent write
**Condition**: database serialization error.
**Response**: the transaction is retried by the retry helper, up to 5 attempts. After the fifth, 500 `internal-error`.
**Recovery**: the client may retry the request. Ballots and seat requests are safe to repeat.

### Scenario: unexpected failure
**Condition**: an uncaught error, a corrupt stored state, a guard hit, a rating input error.
**Response**: 500 `internal-error` with the request id. No stack, message or value.
**Recovery**: the request id ties the report to a log line.

## Testing Strategy

### Unit testing
- Schema tests for each slice route: valid and invalid samples, strictness, discriminated unions.
- Type-level equality tests against the engine's server-entry types (type-only import).
- `problems.ts` registry tests; `problemResponses` rejects an unknown name.
- `toProblem` table tests for each row of the mapping, including the `VerdictGateError` status selector and route split.
- Forbidden-key scanner tests with seeded leaks at depth, and a test that the `workflowOutputId` exception applies to `PracticeBallotResponse` only.
- Registry call test: the generated document lists exactly the registered routes (set equality of method and path). This proves that registering route values into `OpenAPIHono.openAPIRegistry` and calling `getOpenAPI31Document` works in `@hono/zod-openapi` 1.6.3 without mounting handlers. If it does not, the fallback is `OpenAPIRegistry` with the generator it depends on.

### Property-based testing
**Library**: fast-check, `numRuns` of at least 100, each test titled `Feature: api-contract, Property N`, under Vitest. Properties 1 to 14 are in the slice. Properties 15, 16 and 17 are PLANNED.

### Integration testing
- Hono `app.request` against an in-memory round store, session store and idempotency store, with the real engine. No database is needed for contract-level tests. Database integration belongs to the db and api specs.
- One end-to-end walk through the slice: redeem, seat, next pair, ballot (repeated to the last), seat progress, then verdict `not-found` while open.
- Coverage test: every route in `registry.shippedGroups` has a mounted handler, and `services/api` mounts no `/v1` route the contract does not declare.
- CI gate: regenerate `openapi.json`, then `git diff --exit-code`, with no pipe on the exit path. Playwright with axe covers UI specs, not this one.

No test uses seeded votes. Fixtures are synthetic and labelled as such. No test file contains real task text.

## Performance Considerations

- Public read routes (P6 to P11) are cacheable, but an open round's card must not be cached past its state change. Cache rules are decided by the api spec and CloudFront configuration, not here. The stored verdict bytes never change once written, so P9 may be cached long.
- The response guard walks each voter body once. Bodies are small apart from the two output texts, each at most 262,144 characters.
- Each round operation is one transaction that loads and stores one round state. For a plan of 40 seats the state is small; its size grows with the plan. Plan size limits come from the engine's `PLAN_SIZE_LIMITS`. If state size becomes a problem the db spec may split it. DSQL limits (3,000 rows per write transaction) are respected by the db spec.
- The verdict `records` array has one entry per counted ballot of the round, so its size follows the plan.

## Security Considerations

- Bearer tokens are opaque, stored hashed, and have an expiry. Invitation codes are single-use and stored hashed.
- Rate limits apply by class and subject. Redeem and guest-session routes are limited by source.
- The bot-check token (guest sessions) is verified server-side. Its provider is decided in the practice spec.
- Stripe: test mode only; webhook signatures are verified over the raw body with a 300 second timestamp tolerance; event ids are deduplicated; a live key is never written anywhere. Secrets come from SSM Parameter Store.
- Export file names are an allowlist, and `releaseId` allows no path separators. Exports never hold sealed task text for a set that is not retired.
- The rating seed is revealed only inside a verdict of a complete round. Before that only its commitment is public.
- CORS and cookie policy: the design uses bearer headers, not cookies, so there is no CSRF surface. Allowed origins are decided in the api and infra specs.
- No log, problem body or error carries a prompt, key, task body, email or invitation code.

## Dependencies

| Dependency | Use |
|---|---|
| zod 4.6.7 | schemas, JSON Schema conversion for tests |
| @hono/zod-openapi 1.6.3 | `createRoute`, OpenAPI 3.1 document |
| hono 4.13.21 | peer of the above, API runtime |
| @poppy/engine/browser | `ENGINE_ERROR_CODES`, voter types, `parsePairView`, `serializePairView` |
| @poppy/engine (tests only, types) | proof that schemas equal the engine's server-entry types |
| @poppy/engine rating exports (after engine/rating-engine merges) | `RatingResult`, `RatingRecord`, `AttemptEntry`, `RatingInput` (type-only, in tests), `serializeRatingVerdict` and `recomputeRatingVerdict` (in `services/api` and the browser verify path), `RatingInputError` and `SeedCommitmentError` codes |
| vitest, fast-check | tests (versions pinned when added) |
| orval, msw | generated client and mocks; PLANNED, not in this spec's slice |
| oasdiff release binary | breaking-change check in CI; PLANNED. Go tool, never installed from npm |
| core/packages/db | round state, sessions, idempotency records, stored verdict bytes (db spec) |
| @hono/aws-lambda, API Gateway HTTP API | runtime in the api spec |

## Open Questions

1. **Practice ballot storage.** The engine `Ballot` requires a `seatId`. Practice ballots need a practice round state or a defined placeholder seat. Owner: practice spec.
2. **Bot-check provider** for guest sessions. Owner: practice spec.
3. **Envelope content.** What the envelope hashed by `envelopeHash` contains. Owner: pre-registration spec.
4. **Export file columns.** The columns of each of the seven export files. Owner: export spec.
5. **Post-merge rating work.** The three rating type tests and the `RatingInputError` and `SeedCommitmentError` mapping rows. Owner: this spec, a task after `engine/rating-engine` merges.
6. **Evaluation state enum** used by `evaluation-not-ready` and `EvaluationResponse`. Owner: runner spec.
7. **Buyer-side shapes.** Price fields, pack ids and run input. Owner: payments spec.
