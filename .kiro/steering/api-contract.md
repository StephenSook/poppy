---
inclusion: fileMatch
fileMatchPattern: ["core/packages/contract/**", "core/services/api/**"]
---

# API contract rules

These add to tech.md, product.md and evidence.md. They do not repeat them.

## Source of truth
- Zod schemas in core/packages/contract are the one source of truth.
- Declare every route with createRoute from @hono/zod-openapi, with request and response schemas.
- The API serves OpenAPI 3.1 at /v1/openapi.json.
- A script writes the same document to core/packages/contract/openapi.json. That file is committed.
- CI regenerates the file and fails on any diff.

## Versioning
- Every route is under /v1.
- Inside v1, changes are additive only.
- A removed field, a renamed field or a newly required field needs /v2.
- Announce a breaking change first. Its commit subject starts with "CONTRACT:".

## Errors
- Use RFC 9457 application/problem+json with type, title, status, detail, instance and named extensions.
- One problem type per error code, all listed in core/packages/contract/problems.ts.
- Validation errors are 422 with an errors array of { detail, pointer }.
- Every response, success or error, carries requestId.

## Strict requests
- A request body with an unknown field is refused with 422. It is never ignored.

## Blinding at the boundary
- No response to a voter, judge or guest holds any of these:
  - an arm
  - a workflow id or version
  - a creator
  - a model name
  - a baseline flag
  - a side label
  - a RoundState
  - another voter's ballot token or seat id
  - any link from a pair to its workflow
- A voter submits only pairId, ballotToken and choice.
- One exception, for practice only: a practice response may show which output was the workflow's, but only for a practice pair from a retired task set, and only after that practice ballot is recorded.
- Counted voters never get a per-ballot reveal.

## Held-out tasks
- No route returns a task body of a task set that is not retired.
- Creator-facing responses pass through the engine's redactForCreator with the set's sealed bodies.

## Time and order
- The server's own receive time is the engine's now. Never use a client stamp or a queued-event stamp.
- now never goes backwards within a round.
- Before each round operation, the handler calls advance(state, now) and stores the state it returns.
- Reason: a refused operation returns only an error, and would drop the close that advance applied.

## Idempotency
- POST routes that create work take an Idempotency-Key header.
- The key is stored under a unique constraint.
- A reused key with a different body is a 409 problem.
- A ballot takes no Idempotency-Key header. Its ballotToken is the idempotency key.

## Numbers and public reads
- Numbers on judged surfaces come from the database or the public export, through the API. Never from constants in the client.
- Public read routes need no token: verdicts, export files, task commitments, health and status.

## Logs
- Logs never hold a prompt, a key, a task body, an email or an invitation code.
