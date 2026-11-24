# Requirements Document

## Introduction

This document defines the requirements for `core/packages/contract`, the package that defines the HTTP contract of the `/v1` API for poppy. Zod schemas in this package are the single source of truth for every request and response shape. The contract serves six caller classes (public, voter, practice, creator, buyer, webhook), generates a committed OpenAPI 3.1 document, returns every error as an RFC 9457 problem, and holds the blinding line at the HTTP boundary so that a voter, judge or guest response never reveals which side is the AI workflow.

Only a first thin vote slice (public read routes, and the voter redeem/seat/next-pair/ballot/progress routes) is implemented by this spec's tasks. Practice, creator, buyer and webhook routes, and two public routes (the docs page and task commitments), are designed for shape agreement but are explicitly PLANNED and are implemented additively by later specs. Core contains no app name; arena-specific facts arrive through data, not through schema literals.

## Glossary

- **Contract**: The `core/packages/contract` package: Zod schemas, route declarations, the problem registry and the OpenAPI generator.
- **Services_Api**: The `core/services/api` HTTP service that mounts the Contract's routes and supplies their handlers.
- **Route**: A `createRoute` value from `@hono/zod-openapi` declaring one method, path, request schema and response schemas for one endpoint.
- **Caller_Class**: One of `public`, `voter`, `practice` (guest or judge), `creator`, `buyer`, `webhook`. Determines which token rule and which blinding rule apply to a route.
- **Blinded_Response**: A response returned to the `voter`, `judge` or `guest` caller class.
- **Problem**: An RFC 9457 `application/problem+json` error body with members `type`, `title`, `status`, `detail`, `instance` and named extensions.
- **Problem_Registry**: The `problems.ts` file listing every `Problem` type, its status, its extensions and the routes that return it.
- **Engine_Error_Mapping**: The `toProblem` function and its mapping table from an engine `EngineError` (`code` and a selector) to a `Problem`. The selector is `details.reason`, except for `VerdictGateError`, where it is `details.status`.
- **Forbidden_Key_Guard**: The scanner (`collectSchemaKeys`, `findForbiddenKeys`) that checks a schema or a live JSON value for keys matching `FORBIDDEN_KEY_PATTERNS` or outside an allowlist.
- **Round_State**: The engine's serializable state for one round, loaded with `restoreRoundState` and advanced with `advance(state, now)`.
- **Slice**: The first thin vote slice of routes implemented by this spec's tasks, as opposed to routes marked PLANNED for a later spec.
- **Held_Out_Task_Set**: A task set that is not retired, whose task bodies must never appear in any route response.
- **Idempotency_Record**: The stored record keyed by `(actorId, key)` that makes a POST route safe to repeat.
- **Ballot_Token**: An opaque string the Services_Api issues once per pair, stores with that pair's private mapping, and returns beside the `PairView`.
- **Verdict_Document**: The body of the verdict route for a complete round, holding `ratingVerdictText` and `recompute`.
- **Recompute_Input**: The `recompute` member of the Verdict_Document: the engine's `RatingInput` without its hash function.

## Requirements

### Requirement 1: Package and pinned dependencies

**User Story:** As a developer integrating with the API, I want the contract package built on exact, known-good versions of its schema and routing libraries, so that the generated contract is reproducible and does not drift silently.

#### Acceptance Criteria

1. THE Contract SHALL declare in its package manifest a dependency on `zod` whose version specifier is exactly `4.6.7`, with no range operator (no `^`, `~`, `>`, `<`, `*`, `x`, or `latest`).
2. THE Contract SHALL declare in its package manifest a dependency on `@hono/zod-openapi` whose version specifier is exactly `1.6.3`, with no range operator.
3. THE Contract SHALL declare in its package manifest a dependency on `hono` whose version specifier is exactly `4.13.21`, with no range operator.
4. THE Contract SHALL list exactly four entries in its runtime `dependencies` field: `zod`, `hono`, `@hono/zod-openapi` and `@poppy/engine`, and SHALL import `@poppy/engine` only through its `@poppy/engine/browser` entry point.
5. IF a module in the Contract imports the server entry of `@poppy/engine` at runtime (any specifier other than `@poppy/engine/browser`), THEN THE Contract SHALL fail its build with a non-zero exit code that names the offending module, and SHALL produce no build output for that run.
6. IF the version of `zod`, `@hono/zod-openapi` or `hono` resolved in the lockfile differs from Criteria 1 through 3, THEN THE Contract SHALL fail its dependency check with a non-zero exit code naming the package, the expected version and the resolved version.
7. WHERE a dependency's version has not yet been read from the registry (`vitest`, `fast-check`, `msw`, `orval`), THE Contract SHALL omit that dependency from its package manifest until it is first added, and SHALL NOT contain an invented version number for it.

### Requirement 2: OpenAPI 3.1 generation, the committed document and the CI diff gate

**User Story:** As a client developer, I want one generated, committed OpenAPI document that always matches the route declarations, so that I can generate a client without reading the server source.

#### Acceptance Criteria

1. WHEN the generator script runs, THE Contract SHALL produce an OpenAPI document whose `openapi` field matches `3.1.<patch>`, where `<patch>` is a non-negative integer.
2. WHEN the generator script runs twice against the same route declarations, THE Contract SHALL produce byte-identical output (keys sorted alphabetically at every depth, two-space indent, LF line endings, exactly one trailing newline, no timestamps, no absolute paths, no machine-specific values).
3. WHEN the generator script runs, THE Contract SHALL write the document to `core/packages/contract/openapi.json`, and that file SHALL be committed to the repository.
4. THE generated document SHALL include every route of each group listed in `registry.shippedGroups`, and SHALL include no route of any group not listed.
5. IF a route is marked PLANNED, THEN THE Contract SHALL exclude that route from `registry.shippedGroups` and from the generated document.
6. IF the generator fails (a route fails validation, or the output target is not writable), THEN THE generator SHALL exit with a non-zero code, name the failing route or file, and leave the committed file unchanged.
7. WHEN CI runs the generator and compares its output against the committed `core/packages/contract/openapi.json`, THE CI pipeline SHALL fail if the two differ by at least one byte, with no pipe on the exit path of the comparison command.
8. WHEN a client sends `GET /v1/openapi.json`, THE Services_Api SHALL respond with a body byte-identical to the committed file.
9. WHEN the Contract's test suite registers the shipped route values into an `OpenAPIHono` registry without handlers and requests the OpenAPI 3.1 document, THE Contract SHALL produce a document whose set of (method, path) pairs equals exactly the set of registered shipped routes, and the test SHALL fail naming each pair present in only one of the two sets.

### Requirement 3: Additive-only versioning inside /v1

**User Story:** As a client developer, I want the `/v1` API to change only in backward-compatible ways, so that my generated client keeps working without a coordinated release.

#### Acceptance Criteria

1. THE Contract SHALL declare every route under a path beginning with `/v1`.
2. WHERE a change to the Contract adds a new route, a new optional request field, a new response field, or a new enum value on a response field the Contract marks open, THE Contract SHALL classify that change as additive and SHALL accept it within `/v1`.
3. IF a change removes a field, renames a field, makes a previously optional field required, narrows a type, removes an enum value, or changes the `type` or `status` of an existing Problem, THEN THE Contract SHALL classify that change as breaking, SHALL reject it within `/v1`, and SHALL accept it only under a new `/v2` path prefix.
4. IF a comparison of the current OpenAPI document against the last released `/v1` document finds a breaking change, THEN THE CI gate SHALL fail with a non-zero exit code and SHALL list each breaking change by route and field. (PLANNED: the comparison uses the `oasdiff` release binary, never an npm package.)
5. WHEN a commit introduces a breaking change under `/v2`, THE commit's subject line SHALL begin with `CONTRACT:` and SHALL be at most 100 characters.
6. THE `PairView` and `VoterBallotSubmission` schemas SHALL remain identical to the engine's definitions, with no field added, removed or renamed within `/v1`.

### Requirement 4: Caller classes and token rules

**User Story:** As an API operator, I want each route restricted to its intended caller class by a clear token rule, so that a voter's blind session cannot be used to act as a creator, buyer or administrator.

#### Acceptance Criteria

1. THE Contract SHALL define exactly six caller classes, each route assigned exactly one: `public`, `voter`, `practice` (guest and judge), `creator`, `buyer`, `webhook`.
2. WHERE a route's caller class is `public`, THE Contract SHALL require no token for that route.
3. WHERE a route's caller class is `voter`, THE Contract SHALL require an opaque session bearer token obtained by redeeming a single-use invitation.
4. WHERE a route's caller class is `practice`, THE Contract SHALL require an opaque session bearer token obtained by a guest bot-check session or by a judge invitation.
5. WHERE a route's caller class is `creator` or `buyer`, THE Contract SHALL require a Cognito-issued bearer token, and THE Services_Api SHALL additionally check that the authenticated account holds the matching role (`creator` or `buyer`) from the database.
6. WHERE a route's caller class is `webhook`, THE Contract SHALL require a `Stripe-Signature` header instead of a bearer token.
7. IF a request to a non-public route carries a missing, malformed or expired token, THEN THE Services_Api SHALL return the `unauthorized` Problem with a `WWW-Authenticate` header, and SHALL apply no state change.
8. IF a webhook request carries a missing or invalid `Stripe-Signature`, THEN THE Services_Api SHALL return the `unauthorized` Problem and SHALL apply no state change.
9. IF a request carries a valid token of a caller class other than the one the route requires, THEN THE Services_Api SHALL return the `forbidden` Problem and SHALL apply no state change.
10. IF a creator or buyer route receives a valid Cognito token for an account that lacks the matching database role, THEN THE Services_Api SHALL return the `forbidden` Problem and SHALL apply no state change.
11. WHEN a session token is issued or an invitation is redeemed, THE Services_Api SHALL store the session token and the invitation code in hashed form only, and SHALL NOT return the stored value from any read path after the one-time issuance response.

### Requirement 5: Route groups and their shipped-versus-planned status

**User Story:** As a project maintainer, I want every route group's slice status stated explicitly, so that nobody mistakes a designed-only route for a working one.

#### Acceptance Criteria

1. THE Contract SHALL declare exactly ten shipped public routes: health, database health, status, the OpenAPI document, arena listing, round card, verdict list, verdict, export manifest and export file.
2. THE Contract SHALL declare exactly five shipped voter routes: invitation redeem, seat request, next-pair read, ballot submit and seat progress.
3. THE Contract SHALL mark the docs page and task-set commitments PLANNED, not shipped.
4. THE Contract SHALL mark the entire practice route group (guest session, judge session, practice pair, practice ballot) PLANNED for a later spec.
5. THE Contract SHALL mark the entire creator route group (workflow create, version create, evaluation create, evaluation read, evaluation outputs) PLANNED for a later spec.
6. THE Contract SHALL mark the entire buyer route group (listings, checkout sessions, credits, runs) PLANNED for a later spec.
7. THE Contract SHALL mark the webhook route group (`POST /v1/webhooks/stripe`) PLANNED for a later spec.
8. THE Services_Api SHALL mount exactly one handler for each route the Contract declares as shipped.
9. IF a request targets a `/v1` route that is PLANNED or undeclared, THEN THE Services_Api SHALL respond with the `not-found` Problem, SHALL invoke no handler, and SHALL change no data.
10. IF the set of `/v1` routes mounted by the Services_Api differs from the set the Contract declares as shipped, THEN THE build check SHALL fail and SHALL list each route present in only one of the two sets.
11. THE Contract SHALL mark recovery for a voter who loses a session token after a successful redeem PLANNED (a founder re-issues an invitation), and SHALL declare no route for it in this spec.
12. THE Contract SHALL declare the export file name path parameter as exactly one of `manifest.json`, `rounds.csv`, `evaluations.csv`, `tasks.csv`, `seats.csv`, `ballots.csv` and `voters.csv`.
13. IF an export file request names a file outside that list, or a release id containing a path separator, THEN THE Services_Api SHALL return the `validation-error` Problem and SHALL read no file.
14. IF an export request names a release that does not exist, or a listed file that the release does not hold, THEN THE Services_Api SHALL return the `not-found` Problem.

### Requirement 6: Strict request validation

**User Story:** As an API operator, I want every request validated strictly, so that an unexpected field is never silently accepted or ignored.

#### Acceptance Criteria

1. THE Contract SHALL declare every request body and query schema (excluding the webhook route) using `z.strictObject` semantics, so that the generated document shows `additionalProperties: false` for each.
2. IF a request contains an undeclared body field or query parameter, THEN THE Services_Api SHALL return the `validation-error` Problem with one `errors[]` entry per undeclared field naming its `pointer`, and SHALL apply no side effect (zero database writes, ledger entries, model calls or Stripe calls).
3. IF a request body is malformed JSON, THEN THE Services_Api SHALL return the `validation-error` Problem with `errors[].pointer` at the body root, and SHALL apply no side effect.
4. IF a route expecting a JSON body receives a content type other than `application/json`, THEN THE Services_Api SHALL return the `validation-error` Problem with `errors[].pointer` identifying the content-type header, and SHALL apply no side effect.
5. IF a required request body is empty or absent, THEN THE Services_Api SHALL return the `validation-error` Problem with `errors[].pointer` at the body root, and SHALL apply no side effect.
6. IF a path parameter fails its schema, THEN THE Services_Api SHALL return the `validation-error` Problem with `errors[].pointer` identifying that parameter, and SHALL apply no side effect.
7. THE webhook route SHALL be exempt from strict-body validation, and SHALL read only the members its handler uses from the raw body after signature verification succeeds.
8. IF webhook signature verification fails, THEN THE Services_Api SHALL reject the request without reading any body member, and SHALL apply no side effect.
9. THE Services_Api SHALL validate only the declared headers (`Authorization`, `Idempotency-Key`, `Stripe-Signature`) on any route, and SHALL ignore undeclared headers without rejecting the request.

### Requirement 7: The problem registry and RFC 9457 error bodies

**User Story:** As a client developer, I want every error returned in one consistent, machine-readable shape, so that I can handle errors generically across every route.

#### Acceptance Criteria

1. IF any route returns an error, THEN THE Services_Api SHALL return it as `application/problem+json` carrying the members `type`, `title`, `status`, `detail`, `instance`, `requestId` and, where the Problem_Registry defines them, named extensions, with `type`, `title`, `detail` and `instance` each a non-empty string of at most 2,048 characters, `requestId` a non-empty string of at most 128 characters, and `status` an integer equal to the response's HTTP status code.
2. THE Problem_Registry SHALL list exactly one entry per problem name, each with a unique `type` URI and a `status` between 400 and 599 inclusive.
3. WHERE a problem type is not yet returned by any shipped route, THE Problem_Registry SHALL mark that entry `reserved`.
4. WHEN a shipped route first returns a `reserved` problem type, THE Problem_Registry SHALL no longer mark that entry `reserved`.
5. THE Problem_Registry SHALL include, as used by the slice: `validation-error` (422), `unauthorized` (401), `forbidden` (403), `not-found` (404), `idempotency-key-reused` (409), `conflict-round-state` (409), `rate-limited` (429), `dependency-unavailable` (503, returned by database health), `internal-error` (500).
6. THE Problem_Registry SHALL include, reserved until their respective later specs: `evaluation-not-ready`, `budget-exhausted` (402), `insufficient-credits` (402, reserved until the payments spec), `model-refused`, `upstream-model-error`, `service-paused`.
7. IF a route declaration names a problem that has no entry in the Problem_Registry, THEN the Contract's build SHALL fail with a non-zero exit code naming the route and the problem.
8. THE `detail` member of any Problem SHALL be drawn from a fixed template for its type and reason, and SHALL NOT echo a request value, a task body, an output, an id or a token.
9. THE `instance` member of any Problem SHALL equal the literal `urn:request:` followed by that Problem's `requestId` member.

### Requirement 8: The engine error mapping

**User Story:** As an API operator, I want every engine error translated to exactly one registered problem through one total mapping, so that no engine failure mode is left unhandled or leaks engine internals.

#### Acceptance Criteria

1. WHEN the Engine_Error_Mapping receives an `EngineError`, THE Engine_Error_Mapping SHALL return exactly one registered Problem selected only by that error's `code` and its selector (`details.reason`, or `details.status` for `VerdictGateError`), and SHALL NOT copy `message` or any other `details` value into the returned Problem.
2. THE Engine_Error_Mapping SHALL define one row for every pair of each member of `ENGINE_ERROR_CODES` and each selector value the engine currently produces for that code, and each row SHALL name exactly one registered Problem type.
3. IF the engine raises a `code` not in `ENGINE_ERROR_CODES`, or a selector that is absent, not a string, or not listed for that code, THEN THE Engine_Error_Mapping SHALL return the `internal-error` Problem and SHALL NOT throw.
4. WHEN the Engine_Error_Mapping returns a Problem, THE Services_Api SHALL write one log entry containing the error's `code` and its selector (or an explicit absent marker when there is none) and no other error detail.
5. IF an engine `code`, or a (`code`, selector) pair, has no matching row, THEN THE Contract's test suite SHALL fail and name the missing `code` or pair.
6. THE Engine_Error_Mapping SHALL return the same Problem for the same (`code`, selector) pair on every call.
7. WHEN a `VerdictGateError` has `details.status` of `open` or `closed` and arises on the verdict route or the verdict list route, THE Engine_Error_Mapping SHALL return the `not-found` Problem, with the same body as for an unknown round.
8. WHEN a `VerdictGateError` arises on any route other than the verdict route and the verdict list route, THE Engine_Error_Mapping SHALL return the `internal-error` Problem.
9. WHEN a `ConflictError` has `details.reason` of `token-recorded-with-different-choice` or `token-recorded-with-different-record`, THE Engine_Error_Mapping SHALL return the `conflict-round-state` Problem with `engineCode` set to `ConflictError` and `reason` set to that reason.
10. WHEN a `RatingInputError` or `SeedCommitmentError` is mapped, THE Engine_Error_Mapping SHALL return the `internal-error` Problem. (PLANNED: these two rows are added after `engine/rating-engine` merges.)

### Requirement 9: requestId on every response

**User Story:** As a support engineer, I want every response, success or error, to carry a request id, so that I can correlate a client report with a server log line.

#### Acceptance Criteria

1. THE Contract SHALL require a `requestId` member on every JSON success response schema, for every declared status and every union branch.
2. THE Contract SHALL require a `requestId` member on every registered Problem schema.
3. WHERE a route's response is not JSON (the OpenAPI document, an export file, the docs page), THE Contract SHALL declare the `X-Request-Id` response header as required for that route instead of a body member.
4. WHEN a request is received, THE Services_Api SHALL assign exactly one `requestId` at the start of the middleware pipeline, before validation or handling occurs.
5. THE Services_Api SHALL assign each `requestId` as a non-empty string of at most 128 characters, unique within a deployed environment.
6. THE Services_Api SHALL use the same `requestId` value in both the JSON body member (where present) and the `X-Request-Id` header, for every response.
7. IF a request fails validation, is not routed, or raises an unhandled error, THEN THE Problem returned SHALL still carry the `requestId` assigned to that request.

### Requirement 10: Blinding at the boundary

**User Story:** As a voter, I want my responses to never reveal which side is the AI workflow, so that my vote stays genuinely blind.

#### Acceptance Criteria

1. IF a route's caller class is `voter`, `judge` or `guest`, THEN THE Services_Api SHALL NOT include in its response an arm, a workflow id or version, a creator, a model name, a baseline flag, a side label, a Round_State, another voter's ballot token or seat id, or any link from a pair to its workflow.
2. FOR those caller classes, THE Contract SHALL reject any response schema that declares a `seatId` or `taskId` member at any depth.
3. THE `PairView` schema SHALL accept exactly the keys `pairId`, `leftOutputId`, `rightOutputId`, `leftOutput`, `rightOutput`, and SHALL reject an object with an extra key or a missing key.
4. WHEN the Forbidden_Key_Guard is given a Blinded_Response schema, THE Forbidden_Key_Guard SHALL report a pass only if every key at every depth is a member of that schema's allowlist and matches none of `FORBIDDEN_KEY_PATTERNS`, and SHALL otherwise report a failure naming the path of each offending key.
5. BEFORE sending any byte of a Blinded_Response body, THE Services_Api SHALL run the Forbidden_Key_Guard against that body.
6. IF the Forbidden_Key_Guard reports a forbidden key, THEN THE Services_Api SHALL return the `internal-error` Problem instead, SHALL log only the matched key path, and SHALL send no part of the original body.
7. THE ballot-recorded response body SHALL be byte-identical, apart from `requestId`, regardless of whether the submitted `choice` was `left`, `right` or `tie`.
8. THE seat-progress, next-pair `seat-done` and ballot-recorded response schemas SHALL declare none of `left`, `right`, `tie`, `workflowWins`, `baselineWins`, `total`, `perWorkflow`, `perTask`.
9. WHEN a verdict is requested for a round whose status is `complete`, THE Services_Api SHALL return the verdict; the verdict response is public and is exempt from the Blinded_Response rule.
10. IF a verdict is requested for a round whose status is not `complete`, THEN THE Services_Api SHALL return no verdict data, and the response SHALL state that status, which for an `open` round reads "not enough votes yet" as a state, not a loss.
11. WHERE the practice route group is implemented (PLANNED with the practice spec), THE practice ballot response SHALL be the only Blinded_Response that may show which output was the workflow's, as the single member `reveal.workflowOutputId` and nothing else, only for a practice pair built from a retired task set, and only after that practice ballot is recorded.
12. THE ballot-recorded response for a counted voter SHALL declare no `reveal` member, so that a counted voter never receives a per-ballot reveal.
13. WHEN the Services_Api serves a pair to a voter, THE Services_Api SHALL issue one Ballot_Token for that pair, store it with the pair's private mapping, and return it beside the `PairView` in the `pair` branch of the next-pair response.
14. WHEN a voter repeats a next-pair read before answering the current pair, THE Services_Api SHALL return the same `PairView` and the same Ballot_Token.
15. THE `PairView` schema SHALL limit each of `leftOutput` and `rightOutput` to at most 262,144 characters, and SHALL reject a longer value.

### Requirement 11: Held-out task bodies and creator redaction

**User Story:** As a creator, I want to see my workflow's outputs without ever being shown the hidden task text of a task set that has not been retired, so that the held-out evaluation set stays uncompromised.

#### Acceptance Criteria

1. THE Contract SHALL declare no route whose response schema includes a task body belonging to a Held_Out_Task_Set.
2. WHEN task commitments are requested, THE Services_Api SHALL return, per task, exactly a task id, a hash and a `retired` flag, and SHALL NOT return a task body.
3. WHEN a creator-facing route returns evaluation outputs, THE Services_Api SHALL pass every output through the engine's `redactForCreator`, using the sealed bodies of each task set that is not retired, before sending any byte of the response.
4. IF `redactForCreator` reports `sealed-bodies-missing`, `sealed-bodies-mismatch` or `redaction-incomplete` for any output, THEN THE Services_Api SHALL return the `internal-error` Problem, SHALL send none of the outputs, and SHALL leave stored outputs unchanged.
5. WHEN a practice pair is requested from a task belonging to a retired task set, THE Services_Api SHALL build that pair.
6. IF the engine reports `task-set-not-retired` or `task-not-in-set`, THEN THE Services_Api SHALL return the `not-found` Problem, SHALL build no pair, and SHALL return no task body.
7. THE Contract and its tests SHALL NOT contain sealed task text; only task commitments (hashes) SHALL appear in the repository.

### Requirement 12: Server-controlled time and round-state advancement

**User Story:** As a round participant, I want every round-affecting action to use the server's own clock and to apply any pending state transition first, so that a round closes and completes consistently regardless of request timing or client-supplied timestamps.

#### Acceptance Criteria

1. THE Services_Api SHALL read its own receive time exactly once per round-operation request, and SHALL use it as the engine's `now`, ignoring any client-supplied or queued-event timestamp.
2. THE Services_Api SHALL compute `now` for a round operation as the maximum of the current receive time and the round's last stored `now`, so that `now` never decreases within a round across requests.
3. BEFORE each round operation (seat request, ballot submit, seat close, round-status read, next-pair read), THE Services_Api SHALL load the current Round_State, call `advance(state, now)`, and store the state `advance` returns.
4. IF the operation following `advance` is refused, THEN THE Services_Api SHALL still commit the state that `advance` returned, and SHALL return the refusal as an error.
5. IF the transaction fails with a serialization error, THEN THE Services_Api SHALL retry the whole transaction with a freshly loaded state, up to 5 attempts; IF the fifth attempt still fails, THEN THE Services_Api SHALL return the `internal-error` Problem and SHALL leave the stored state as it was before the retry sequence.
6. THE Services_Api SHALL perform the state load, `advance`, the operation and the state store within one database transaction.
7. WHEN a verdict is read, THE Services_Api SHALL call `advance` and then `roundStatus(state, now)`, SHALL return a verdict only when that status is `complete`, and SHALL otherwise return no verdict together with the current status, which for an incomplete round reads "not enough votes yet".
8. WHEN the Services_Api builds a seat deadline for a seat request, THE Services_Api SHALL set it to the minimum of the seat's assignment time plus the arena's configured seat duration (default 48 hours) and the round deadline, and SHALL NOT read it from a client.

### Requirement 13: Idempotency on work-creating routes

**User Story:** As a client developer, I want a safe way to retry a request that creates work, so that a network retry never creates a duplicate effect.

#### Acceptance Criteria

1. WHERE a POST route creates work, THE Contract SHALL require an `Idempotency-Key` header, except the ballot route, which takes no such header (see Criterion 7).
2. THE Services_Api SHALL accept an `Idempotency-Key` value of 1 to 128 printable ASCII characters (0x21 to 0x7E), and SHALL store each Idempotency_Record under a unique constraint on `(actorId, key)`.
3. WHEN a request repeats a key with the same actor and the same request content after the first request has completed, THE Services_Api SHALL return the stored status and body with a fresh `requestId` and header `Idempotent-Replay: true`, and SHALL apply no second effect.
4. IF a request repeats a key with the same actor but different request content, THEN THE Services_Api SHALL return the `idempotency-key-reused` Problem with `reason: 'different-body'`, SHALL apply no effect, and SHALL leave the stored record unchanged.
5. IF a request repeats a key while the first request with that key is still in flight, THEN THE Services_Api SHALL return the `idempotency-key-reused` Problem with `reason: 'in-flight'`, and SHALL apply no second effect.
6. IF a route requires an `Idempotency-Key` header and the request omits it or supplies a value outside 1 to 128 printable ASCII characters, THEN THE Services_Api SHALL return the `validation-error` Problem with pointer `#/headers/Idempotency-Key`, SHALL apply no effect, and SHALL create no record.
7. THE ballot route SHALL declare no `Idempotency-Key` header, and its `ballotToken` SHALL serve as the idempotency key, so that a repeat with the same token and the same content returns the same body and applies no second effect.
8. IF two concurrent requests race on the same `(actorId, key)`, THEN exactly one SHALL proceed to the handler and THE Services_Api SHALL return the `idempotency-key-reused` Problem with `reason: 'in-flight'` to the other.
9. THE Services_Api SHALL keep each Idempotency_Record for 30 days and SHALL then delete it in batches of at most 3,000 rows per write transaction, after which a repeated key is a new request.

### Requirement 14: Numbers sourced from the database or the public export

**User Story:** As a buyer or voter, I want every number I see to reflect real recorded data, so that I never act on an invented or placeholder figure.

#### Acceptance Criteria

1. THE Services_Api SHALL derive every number returned on a public or buyer-facing route from exactly one of the database, the public export or a generated fact file, and SHALL NOT derive it from a constant in client code or in Services_Api source.
2. IF a numeric field's source holds zero records for that field, THEN THE Services_Api SHALL return `null` for that field together with a non-empty `evidence` string naming its source, rather than `0` or any other placeholder value.
3. THE credits response SHALL derive its balance as the sum of the append-only ledger's entries, and SHALL NOT derive it from a stored running total.
4. THE listing response SHALL derive every number it returns from the database.
5. IF a number's source cannot be read, THEN THE Services_Api SHALL return a `problem+json` error and SHALL omit that field rather than substitute a cached, constant or placeholder value.
6. THE Contract SHALL declare a required `seeded` boolean member only on responses that can return seeded rows, which in the slice are each item of the arena list and the round card, and THE Services_Api SHALL set it to `true` when the row was created by seeding.

### Requirement 15: Log content restrictions

**User Story:** As a security-conscious operator, I want logs that never carry sensitive or blinding-breaking content, so that reading logs cannot leak a prompt, a secret, or which side is the workflow.

#### Acceptance Criteria

1. THE Services_Api SHALL emit log fields only from an explicit allowlist: `requestId`, route id, method, status, problem type, engine code, engine reason, duration in milliseconds, caller class, and a hashed subject id.
2. THE Services_Api SHALL NOT log a prompt, a key, a task body, an email address, an invitation code, an `Authorization` value, a session token, a `Stripe-Signature` value, a ballot `choice`, or a pair id, in any field at any level.
3. THE Services_Api SHALL NOT log a full request or response body, including when handling an error.
4. IF a field is not on the logging allowlist, THEN THE Services_Api SHALL omit that field's name and value entirely rather than mask it.
5. THE Services_Api SHALL log a subject identifier only as a one-way hash.
6. IF an error is thrown, THEN THE Services_Api SHALL log only allowlisted fields, and SHALL NOT log the error's message text, stack trace, or any cause chain that may contain request data.

### Requirement 16: Webhook event handling (PLANNED)

**User Story:** As a payments operator, I want Stripe webhook events applied exactly once and only after signature verification, so that a replayed or forged event cannot duplicate or forge a payment effect.

#### Acceptance Criteria

1. WHERE the webhook route is implemented, THE Services_Api SHALL verify the `Stripe-Signature` over the raw, unmodified request body before reading any field from that body.
2. IF the signature is missing, malformed or mismatched, or its timestamp falls outside a tolerance of 300 seconds, THEN THE Services_Api SHALL return the `unauthorized` Problem, SHALL write no ledger entry, and SHALL change no payment, credit or payout state.
3. WHEN a webhook event id has already been recorded, THE Services_Api SHALL return `{ requestId, received: true, duplicate: true }`, and SHALL apply no second ledger entry or state change.
4. WHEN a webhook event is verified and its id is not yet recorded, THE Services_Api SHALL record the event id and apply its effect atomically.
5. IF two requests carrying the same event id arrive concurrently, THEN THE Services_Api SHALL apply the effect for exactly one of them and SHALL return the duplicate response to the other.
6. THIS requirement is PLANNED for the payments spec and is not implemented by this spec's tasks.

### Requirement 17: Verdict document and browser recompute

**User Story:** As a buyer or voter, I want the verdict to carry the exact text and the recorded inputs it came from, so that my browser can recompute it and confirm the server served what the recorded inputs produce.

#### Acceptance Criteria

1. THE Verdict_Document SHALL carry `requestId`, `roundId`, `arenaId`, `roundStatus` fixed to `complete`, `ratingVerdictText` (the exact text `serializeRatingVerdict` wrote, decoded from its UTF-8 bytes) and `recompute`, and THE Recompute_Input SHALL carry `plan`, `workflowIds`, `taskIds`, `records` (each with `taskId`, `workflowId` and `result` of `workflow`, `baseline` or `tie`, one per counted ballot of the complete round), `attempts` (each with `workflowId` and `attemptNumber` of 1 or 2), `resampleCount` (always present), `seed` and `seedCommitment`, and no tally.
2. WHEN the engine's `recomputeRatingVerdict` is run over the Recompute_Input with SHA-256 as the hash function, THE Verdict_Document SHALL yield bytes equal to `new TextEncoder().encode(ratingVerdictText)`. (PLANNED until `engine/rating-engine` merges.)
3. WHEN `engine/rating-engine` has merged, THE Contract's test suite SHALL include a type-only test proving that the `records` item schema equals `RatingRecord`, the `attempts` item schema equals `AttemptEntry`, `RatingResultSchema` equals `RatingResult`, and the inferred type of `recompute` is assignable to `Omit<RatingInput, 'hash'>`. (PLANNED until the merge.)
4. THE Verdict_Document SHALL contain no pair id, no ballot token, no seat id and no `left` or `right` side label at any depth; THE Services_Api SHALL translate each `left` or `right` choice to `workflow` or `baseline` with the private mapping before storing the records.
5. WHEN a round first reads `complete`, THE Services_Api SHALL compute the verdict once, SHALL store the verdict bytes together with the Recompute_Input, and SHALL serve the stored bytes unchanged on every later read without recomputing.
6. THE Contract SHALL encode `envelopeHash`, `taskSetHash` and `seedCommitment` as the SHA-256 of the UTF-8 bytes, in lowercase hexadecimal of exactly 64 characters.
7. THE round card response SHALL carry `seedCommitment` and SHALL NOT carry `seed`, and THE Services_Api SHALL reveal `seed` only inside the Verdict_Document of a complete round.

## Open Items

The following items remain open and are explicitly not resolved by this requirements document. Each names the spec that owns it.

1. Practice ballot storage: the engine `Ballot` requires a `seatId`, so practice ballots need a practice round state or a defined placeholder seat. Owner: practice spec.
2. Bot-check provider for guest sessions. Owner: practice spec.
3. Envelope content: what the envelope hashed by `envelopeHash` contains. Owner: pre-registration spec.
4. Export file columns for each of the seven export files. Owner: export spec.
5. Post-merge rating work: the rating type test of Requirement 17.3 and the `RatingInputError` and `SeedCommitmentError` mapping rows of Requirement 8.10. Owner: this spec, as a task after `engine/rating-engine` merges.
6. The evaluation state enum used by `evaluation-not-ready` and the evaluation response. Owner: runner spec.
7. Buyer-side shapes: price fields, pack ids and run input. Owner: payments spec.
