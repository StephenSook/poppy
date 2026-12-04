# Design Document

## Overview

This spec adds the judge-practice slice and the counted-voter reveal to the existing `/v1` API, on top of the voter group already shipped in `core/packages/contract/src/routes/voter.ts` and `core/services/api/src/routes/voter.ts`. It adds no web layer: the practice screens, the judge door screen and the reveal page stay PLANNED, as recorded in `.kiro/specs/api-contract/design.md`.

Three caller classes now exist side by side on `/v1`: public (no token), voter (`Voter_Token`), and judge (`Judge_Token`). A judge can reach only X3 and X4. A voter can reach V1 to V5 and the new Reveal_Route, never X3 or X4. The separation is enforced by two small Hono middlewares (`voterAuth`, already shipped, and a new `judgeAuth`) plus one round-binding check shared by both practice routes.

Practice data is additive and walled off from every counted number:

- A `judge_invitations` table (new) and a `token_hash` column added to the existing `judge_sessions` table (the table itself shipped in migration 0028; this spec only adds the hash column and its index) carry judge identity and never touch `voter_sessions`, `invitations`, `seats` or `participants`.
- Practice pairs are built by the engine's `buildPracticePair` straight from a retired, `practice`-class task set's stored runs. No run, no output and no task of a counted set ever reaches a practice pair. A practice pair is stored as a `sealed.pairs` row like any other pair, with `seat_id` and `entry_index` both `NULL` (already allowed by `pairs_entry_index_null_iff_seat_null`) — no new table, no column added to `sealed.pairs`.
- Practice ballots are rows in the existing `ballots` table with `evidence_class = 'judge'`, `seat_id NULL`, `entry_index NULL`, `judge_session_id` set — a shape the `ballots_evidence_consistency_check` constraint (migration 0030) already allows. `loadRound` in `core/services/api/src/round.ts` already filters its ballot read to `evidence_class = 'counted'` (around lines 136-145), so practice ballots never enter `RoundState`, `selectVerdictBallots`'s input, a seat, or a verdict, with no code change needed there.

The reveal route answers `{ available: false }` until the round has ended and the caller's own seats are all finished, decided entirely server-side from the round state the voter's own session already resolves to.

## Architecture

```
core/packages/contract/src/routes/
  voter.ts        (existing: V1-V5; adds the Reveal_Route, V6)
  practice.ts      (new: X3, X4)
core/packages/contract/src/
  registry.ts      (adds a 'judge' CallerClass and group)
  guards/forbidden-keys.ts  (adds workflowOutputId exceptions for the reveal schema)

core/services/api/src/routes/
  voter.ts         (existing: adds judgeAuth-adjacent checks for V6, and the Reveal_Route handler)
  practice.ts      (new: X3, X4 handlers)
core/services/api/src/
  seed.ts          (extended: optional practice set + judge invitations)

core/packages/engine/src/
  heldout.ts       (existing: buildPracticePair, isRetired — unchanged)
  seeds.ts         (existing: practiceSeed, createPracticeGenerator — unchanged)

core/packages/db/drizzle/
  0157_create_table_judge_invitations.sql
  0158_alter_judge_sessions_add_token_hash.sql
  0159_idx_judge_invitations_code_hash_uidx.sql
  0160_idx_judge_sessions_token_hash_uidx.sql
  0161_grant_judge_invitations_round_op.sql
```

Five migrations (the four below plus one grant), no fifth table. `sealed.pairs` already has every column a practice pair needs; `seat_id`/`entry_index` are `NULL` for a practice pair exactly as the existing `pairs_entry_index_null_iff_seat_null` check already allows.

No app name appears in any of the above. `arenaKind` is read as an opaque string.

### Caller classes and the registry

`core/packages/contract/src/registry.ts` currently lists `CALLER_CLASSES = ['public', 'voter']`. This spec adds `'judge'`:

```typescript
export const CALLER_CLASSES = ['public', 'voter', 'judge'] as const;
```

and a third shipped group, `group('judge', 'judge', practiceRoutes)`, appended to `registry.shippedGroups`. `practiceRoutes` is exported from the new `routes/practice.ts` the same way `voterRoutes` is exported today.

### Request flow: X3 (next practice pair)

```
Judge_Token --> judgeAuth --> load judge_sessions row (+ round_id)
  --> round in path must equal session.round_id, else 403
  --> find this arena's one retired, class='practice' task_set
  --> if none: 404 not-found
  --> find/compute this judge_session's current practice pair:
        - sort the Practice_Set's task ids by hash(practiceSeed, sessionId,
          taskId) — this sort happens in the engine, in memory, once per
          call; no database ORDER BY is ever treated as canonical order
        - walk that sorted order and find the first task id for which this
          Judge_Session holds no Practice_Ballot (read back the same way
          "already seen" is read today, see "Deriving a practice pair id"
          below) — that task is "next"
        - if no such task id remains (every task has a Practice_Ballot for
          this session): 404 not-found, detail "You have seen every
          practice pair." (3.9)
        - derive this pair's id deterministically from practiceSeed + the
          judge_session's id + the task id (see below); look up sealed.pairs
          by that id first
        - if a row with that id already exists: return it unchanged (3.7) —
          this makes a repeated X3 call idempotent with no extra state
        - else: call buildPracticePair(request, taskSet, generator, idSource,
          hash, issuedIds) with runs read the same way runsFor reads them,
          insert the result into sealed.pairs with that deterministic id,
          seat_id = NULL, entry_index = NULL
  --> guarded('NextPracticePairResponse', ...) --> 200
```

Advancing (3.8) falls out of the same walk with no extra state: once X4 records a Practice_Ballot for the task at position *k* in the session's sorted order, the next X3 call's walk skips past position *k* (it now has a ballot) and lands on position *k + 1* — the "current" pair is always the first unanswered position in a fixed, per-session order, so recording a ballot is the only thing that can advance it, and calling X3 without an intervening X4 can never advance it.

`buildPracticePair` (unchanged, `core/packages/engine/src/heldout.ts`) refuses any task set that `isRetired` rejects, so a set that is not retired or not of class `practice` can never produce a pair; the handler's own task-set lookup (`class = 'practice' AND retired_at IS NOT NULL`) is the first gate, and `buildPracticePair`'s own check is the second, defense in depth. The generator is seeded from `practiceSeed`/`createPracticeGenerator` (`core/packages/engine/src/seeds.ts`), which refuses a seed equal to any counted-round seed passed to it — the handler passes the arena's counted-round seeds it already has on hand (from `sealed.side_seeds`) as the exclusion list, so a practice seed can never coincide with a real round's seed.

#### Deriving a practice pair id (no new column)

`sealed.pairs` has no column naming a judge session, and this spec adds none. Idempotence for X3 (Requirement 3.7) comes instead from a deterministic pair id: `pairId = hash(practiceSeed, judgeSessionId, taskId)` (the engine's existing id-hashing helper, the same one `buildPracticePair` already uses to derive output ids, applied here to derive the pair's own id instead of letting `idSource` pick a random one). Two consequences:

- A second X3 call for the same session and the same next task always recomputes the same id, finds the existing `sealed.pairs` row, and returns it unchanged — idempotent with no lookup table.
- "Which task has this session already seen" is answered by reading back the practice ballots recorded for this Judge_Session (`SELECT pair_id FROM ballots WHERE judge_session_id = $1`), mapping each back to a task id through its `sealed.pairs` row, and comparing against the session's full sorted task order (see below) — a bounded lookup (bounded by the practice set's size, which is small), picking the first task id in that order with no matching ballot as "next".

**The session's task order.** Each Judge_Session walks the Practice_Set's tasks in an order unique to that session: the engine sorts the Practice_Set's task ids by the numeric value of `hash(practiceSeed, sessionId, taskId)` (ascending), entirely in memory, once per X3 call — cheap, since a Practice_Set is small. No `ORDER BY` result from the database is ever treated as canonical; the engine's own sort is the only source of order. Because the sort key mixes in `sessionId`, two Judge_Sessions on the same Practice_Set see the tasks in different orders in general, while the same session always recomputes the same order from the same inputs (deterministic, reproducible across reloads and across requests).

This is the smallest additive option: it reuses `sealed.pairs` and `ballots` as they exist today, adds no column and no table, and trades a per-call bounded walk (bounded by the practice set's size) for the row that a `judge_session_id` column on `sealed.pairs` or a `next_index` column on `judge_sessions` would otherwise have let the handler find directly.

### Request flow: X4 (practice ballot)

```
Judge_Token --> judgeAuth --> round-binding check (403 on mismatch)
  --> look up the stored practice pair in sealed.pairs by pairId
  --> pairId/ballotToken must match that stored pair, and the pair's id must
      hash-derive from this judge_session's id (see above), else 404
  --> if a ballot already exists for this ballotToken:
        - same choice  --> return the same PracticeBallotResponse (idempotent)
        - different choice --> 409 conflict-round-state,
              reason 'token-recorded-with-different-choice'
  --> else: INSERT INTO ballots (..., evidence_class='judge', seat_id=NULL,
        entry_index=NULL, judge_session_id=..., choice=..., seq=MAX(seq)+1 ...)
        using the retry helper on a 40001 (same approach as persistChanges
        in core/services/api/src/round.ts)
  --> guarded('PracticeBallotResponse', { recorded: true,
        reveal: { workflowOutputId } }) --> 200
```

The ballot's `seq` is computed the same way `persistChanges` computes it for counted ballots (`SELECT MAX(seq)::text AS max FROM ballots WHERE round_id = $1`, then `+1`), inside the same transaction as the insert, retried on a serialization error with the db package's retry helper — there is one shared ballots sequence across evidence classes, so no race between a judge and a voter can double-assign a `seq`.

`workflowOutputId` is read from the stored pair record (the `workflow`-side output id the engine's `buildPairView`/`assignSides` already computed when the pair was built), never recomputed from the choice — so the reveal is correct regardless of which side the judge picked.

### Request flow: the Reveal_Route (V6)

```
Voter_Token --> voterAuth (existing, unchanged)
  --> runRoundOperation-style load of the round and the caller's own seat(s)
  --> if round is not ended (roundStatus != 'complete' and != 'closed' in the
      sense the round's own advance/roundStatus logic defines "ended"):
        return { available: false }
  --> if any of the caller's seats in this arena is not 'finished':
        return { available: false }
  --> else: read the caller's own counted ballots for this round from
      `ballots WHERE seat_id = <own seat uuid(s)> AND evidence_class = 'counted'`,
      join `sealed.pairs` for (pairId, left_arm/right_arm) to find which side
      was the workflow, and return
      { available: true, ballots: [{ pairId, choice, workflowOutputId }, ...] }
```

Only rows scoped to the caller's own seat ids are read — no query ever ranges over another voter's seat or over `evidence_class = 'judge'` rows, so Requirement 5.5 holds by construction, not by a later filter.

### Fixing the reveal response member names

The task notes call out that the reveal response's member names need fixing (e.g. `available`, `ballots[{pairId, choice, workflowOutputId}]`). The schema below is the corrected shape — it is written directly into the contract this way; there is no earlier shipped version of this schema to migrate.

## Components and Interfaces

### Contract: `core/packages/contract/src/routes/practice.ts` (new)

```typescript
import { createRoute, z } from '@hono/zod-openapi';
import { problemResponses, type ProblemName } from '../../problems.js';
import { IdSchema, request, voterResponse } from '../common.js';
import { PairViewSchema, VoterBallotSubmissionSchema } from '../engine-aligned.js';

export const PRACTICE_PATHS = {
  nextPair: '/v1/rounds/{roundId}/practice/next-pair',
  ballots: '/v1/rounds/{roundId}/practice/ballots',
} as const;

export const JUDGE_SECURITY_SCHEME = 'judgeBearer';
const judgeSecurity = [{ [JUDGE_SECURITY_SCHEME]: [] as string[] }];

const RoundParams = request({ roundId: IdSchema });
const NoQuery = z.strictObject({});
const json = <T extends z.ZodType>(schema: T) => ({ 'application/json': { schema } });
const routeId = (method: 'get' | 'post', path: string) => `${method} ${path}`;
const problems = <const N extends readonly ProblemName[]>(method: 'get' | 'post', path: string, names: N) =>
  problemResponses(routeId(method, path), names);

/** X3 response. Same PairView as V3's pair, plus the practice ballotToken. */
export const NextPracticePairResponse = voterResponse({
  pair: PairViewSchema,
  ballotToken: z.string().min(1),
}).meta({ id: 'NextPracticePairResponse' });

/** X4 response. `reveal` carries only the workflow's output id — the one documented exception. */
export const PracticeBallotResponse = voterResponse({
  recorded: z.literal(true),
  reveal: z.strictObject({ workflowOutputId: z.string().min(1) }),
}).meta({ id: 'PracticeBallotResponse' });

/** X3 */
export const getNextPracticePair = createRoute({
  method: 'get',
  path: PRACTICE_PATHS.nextPair,
  tags: ['practice'],
  security: judgeSecurity,
  request: { params: RoundParams, query: NoQuery },
  responses: {
    200: { description: 'The next practice pair, with its ballot token', content: json(NextPracticePairResponse) },
    ...problems('get', PRACTICE_PATHS.nextPair, [
      'validation-error', 'unauthorized', 'forbidden', 'not-found', 'rate-limited', 'internal-error',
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
      'validation-error', 'unauthorized', 'forbidden', 'not-found', 'conflict-round-state',
      'rate-limited', 'internal-error',
    ]),
  },
});

export const practiceRoutes = [getNextPracticePair, submitPracticeBallot] as const;
```

### Contract: the Reveal_Route added to `core/packages/contract/src/routes/voter.ts`

```typescript
export const VOTER_PATHS = {
  // ...existing...
  reveal: '/v1/rounds/{roundId}/seat/reveal',
} as const;

/** One of the caller's own counted ballots, with the side the caller chose and the output
 *  id that was the workflow's. The one documented exception outside the practice schemas. */
const RevealBallot = z.strictObject({
  pairId: z.string().min(1),
  choice: z.enum(['left', 'right', 'tie']),
  workflowOutputId: z.string().min(1),
});

/** V6 response. `available: false` carries no `ballots` member at all. */
export const RevealResponse = z
  .discriminatedUnion('available', [
    voterResponse({ available: z.literal(false) }),
    voterResponse({ available: z.literal(true), ballots: z.array(RevealBallot) }),
  ])
  .meta({ id: 'RevealResponse' });

/** V6 */
export const getReveal = createRoute({
  method: 'get',
  path: VOTER_PATHS.reveal,
  tags: ['voter'],
  security: voterSecurity,
  request: { params: RoundParams, query: NoQuery },
  responses: {
    200: { description: 'Whether the reveal is available, and the caller’s own ballots if so', content: json(RevealResponse) },
    ...problems('get', VOTER_PATHS.reveal, [
      'validation-error', 'unauthorized', 'forbidden', 'not-found', 'rate-limited', 'internal-error',
    ]),
  },
});

export const voterRoutes = [redeemInvitation, claimSeat, getNextPair, submitBallot, getSeatProgress, getReveal] as const;
```

### Guard: `core/packages/contract/src/guards/forbidden-keys.ts`

```typescript
export const KEY_EXCEPTIONS: Readonly<Record<string, readonly string[]>> = {
  PracticeBallotResponse: ['reveal.workflowOutputId'],
  RevealResponse: ['ballots[].workflowOutputId'],
};

export const SCHEMA_ALLOWLISTS: Readonly<Record<string, readonly string[]>> = {
  // ...existing...
  NextPracticePairResponse: ['requestId', 'pair', 'ballotToken', ...PAIR_VIEW_PATHS.map((k) => `pair.${k}`)],
  PracticeBallotResponse: ['requestId', 'recorded', 'reveal', 'reveal.workflowOutputId'],
  RevealResponse: ['requestId', 'available', 'ballots', 'ballots[].pairId', 'ballots[].choice', 'ballots[].workflowOutputId'],
};

export const BRANCH_ALLOWLISTS: Readonly<Record<string, BranchAllowlist>> = {
  // ...existing NextPairResponse...
  RevealResponse: {
    discriminator: 'available',
    branches: {
      false: ['requestId', 'available'],
      true: ['requestId', 'available', 'ballots', 'ballots[].pairId', 'ballots[].choice', 'ballots[].workflowOutputId'],
    },
  },
};
```

`workflowOutputId` continues to match `/workflow/i` in `FORBIDDEN_KEY_PATTERNS`, so it stays rejected at any path other than these two declared exceptions — in every other schema's allowlist and in `findForbiddenKeys` with any other `schemaId`, inserting `workflowOutputId` anywhere still fails the scan.

### Contract: `arenaKind` on `ArenaListResponse` (`routes/public.ts`)

```typescript
export const ArenaListResponse = response({
  arenas: z.array(
    z.object({
      arenaId: IdSchema,
      name: z.string().min(1),
      summary: z.string(),
      currentRoundId: IdSchema.nullable(),
      seeded: z.boolean(),
      arenaKind: z.string().min(1),
    }),
  ),
}).meta({ id: 'ArenaListResponse' });
```

`core/services/api/src/routes/public.ts`'s P6 handler adds `arena_kind` to its `SELECT` and maps it straight through:

```typescript
const arenas = await deps.pool.query<{ id: string; name: string; summary: string; seeded: boolean; arena_kind: string }>(
  'SELECT id, name, summary, seeded, arena_kind FROM arenas',
);
// ...
arenaKind: arena.arena_kind,
```

No app name is introduced; `arena_kind` is read back unchanged as opaque data, exactly as `arenas.arena_kind` was written by `seedRound`.

### API: `judgeAuth` middleware (new, alongside the existing `voterAuth` in `core/services/api/src/routes/voter.ts`, or a sibling in `routes/practice.ts`)

```typescript
const BEARER = /^Bearer ([A-Za-z0-9_-]{16,256})$/;

export function judgeAuth(deps: Deps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const match = BEARER.exec(c.req.header('authorization') ?? '');
    const token = match?.[1];
    if (token === undefined) throw unauthorized();
    const result = await deps.pool.query<{ id: string; round_id: string; expires_at: Date }>(
      'SELECT id, round_id, expires_at FROM judge_sessions WHERE token_hash = $1',
      [sha256Hex(token)],
    );
    const row = result.rows[0];
    if (row === undefined) {
      // Recognised as a live voter token: wrong class, 403. Anything else: 401.
      if (await isLiveVoterToken(deps.pool, sha256Hex(token), c.get('now'))) throw new ProblemError('forbidden');
      throw unauthorized();
    }
    if (row.expires_at.getTime() <= c.get('now')) throw unauthorized();
    const { roundId } = c.req.param();
    if (roundId !== undefined && roundId !== row.round_id) throw new ProblemError('forbidden');
    c.set('judgeSessionId', row.id);
    c.set('judgeRoundId', row.round_id);
    await next();
  };
}
```

`judgeAuth` is mounted only on `PRACTICE_PATHS.nextPair` and `PRACTICE_PATHS.ballots`. `voterAuth` is unchanged and continues to read `voter_sessions` only — it has no awareness of `judge_sessions`, so a judge token never authenticates a voter route and vice versa; each middleware's own "row not found" path is what turns a wrong-class token into 401, while the cross-class 403 cases (Requirement 2.2, 2.3) come from a small check added to each handler group: if `voterAuth` is asked for a token whose SHA-256 matches a live `judge_sessions.token_hash` (and not any `voter_sessions.token_hash`), it returns 403 forbidden instead of 401 — and symmetrically for `judgeAuth` against `voter_sessions`. This keeps "unrecognised anywhere" at 401 and "recognised, but the wrong class" at 403, per Requirement 2.4 vs 2.2/2.3.

### API: V1 (`redeemInvitation`) gains the judge branch

V1's handler, in the same transaction that already looks up `invitations`, adds a second lookup against the new `judge_invitations` table when the first lookup finds no row:

```typescript
const redeemed = await inTransaction(deps.pool, async (tx) => {
  const voterRow = await tx.query(/* existing invitations lookup, FOR UPDATE */);
  if (voterRow.rows[0] !== undefined && voterRow.rows[0].redeemed_at === null) {
    /* existing voter path, unchanged */
    return { kind: 'voter' as const, ... };
  }
  const judgeRow = await tx.query<{ id: string; round_id: string; account_link_id: string; redeemed_at: Date | null; expires_at: Date }>(
    'SELECT id, round_id, account_link_id, redeemed_at, expires_at FROM judge_invitations WHERE code_hash = $1 FOR UPDATE',
    [sha256Hex(invitationCode)],
  );
  const invitation = judgeRow.rows[0];
  if (invitation === undefined || invitation.redeemed_at !== null || invitation.expires_at.getTime() <= now) {
    return { kind: 'not-found' as const };
  }
  await tx.query('UPDATE judge_invitations SET redeemed_at = $2 WHERE id = $1 AND redeemed_at IS NULL', [invitation.id, iso(now)]);
  const sessionId = deps.newId();
  await tx.query(
    `INSERT INTO judge_sessions (id, round_id, account_link_id, token_hash, created_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [sessionId, invitation.round_id, invitation.account_link_id, sha256Hex(token), iso(now), iso(expiresAt)],
  );
  return { kind: 'judge' as const };
});
if (redeemed.kind === 'not-found') throw notFound(); // byte-identical Not_Found_Body (Requirement 1.4)
return c.json(
  guarded('RedeemResponse', {
    requestId: c.get('requestId'),
    sessionToken: token,
    expiresAt: iso(expiresAt),
    role: redeemed.kind, // 'voter' | 'judge'
  }),
  200,
);
```

Both "unknown code", "already-used voter code" and "already-used judge code" paths throw the same `notFound()` helper that already produces the shared `Not_Found_Body`, so the three cases are byte-identical by construction (same function, same problem name, no branch-specific detail).

`RedeemResponse.role` becomes `z.enum(['voter', 'judge'])` in the contract (an additive relaxation of the existing `z.literal('voter')`, since `/v1` only changes additively and no existing value is removed).

### Engine: unchanged

`buildPracticePair`, `isRetired`, `practiceSeed`, `createPracticeGenerator` (`core/packages/engine/src/heldout.ts`, `seeds.ts`) are used as they exist today; this spec adds no engine code, only API-side callers.

### Seed: `core/services/api/src/seed.ts` extension

`RoundSeedInput` gains two optional fields:

```typescript
export interface RoundSeedInput {
  // ...existing...
  readonly practiceTaskBodies?: readonly string[];
  readonly judgeCodeCount?: number;
  /** Required when judgeCodeCount > 0. Run-time input, not a constant in the repo. */
  readonly judgeCodeExpiresAt?: Date;
}

export interface RoundSeedResult {
  // ...existing...
  readonly judgeInvitationCodes: readonly string[];
}
```

When `practiceTaskBodies` is given, `seedRound`, inside the same write transaction, hashes each body, inserts one `task_sets` row with `class = 'practice'` and `retired_at` set to `at` (so the set is retired at creation — it is a static practice set, never opened for new tasks), and writes the sealed bodies to `sealed.task_bodies` keyed by the new tasks, then immediately calls the engine's retirement path (`retireTaskSet`, same transaction shape as `.kiro/specs/data-model/design.md` describes) so `isRetired` holds the moment seeding finishes. Looking the arena's practice set up by `(arena_kind, class = 'practice')` before inserting makes a second run on the same input a no-op for the set (Requirement 9.5), the same pattern `seedRound` already uses for `arenas` and `arena_envelopes` dedup by natural key.

When `judgeCodeCount` is given (default 0), `seedRound` creates that many `judge_invitations` rows the same way it creates voter `invitations`: one random code per row, stored only as its SHA-256 hash, the raw codes returned once in `judgeInvitationCodes` and never written to a file — `seed-cli.ts` prints them to stdout exactly as it does for voter codes today.

`practiceTaskBodies` and the generated judge codes are run-time input, never committed; the sealed task bodies this spec's seed module writes come only from that out-of-repo input, consistent with "Sealed tasks never enter this repo."

## Data Models

### New table: `judge_invitations`

```sql
CREATE TABLE judge_invitations (
  id uuid NOT NULL,
  code_hash text NOT NULL,
  round_id uuid NOT NULL REFERENCES rounds (id),
  account_link_id uuid NOT NULL REFERENCES account_links (id),
  redeemed_at timestamptz,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);
```

`expires_at` is what makes the "expired" case of Requirement 1.4 real: the existing `invitations` table has no expiry column, so the judge table carries its own. V1 treats `expires_at <= now` exactly like an unknown or used code.

One judge invitation names the round directly (not the arena), matching how `judge_sessions.round_id` already works — the session simply copies `round_id` from the invitation it redeemed, which is what binds Requirement 1.2.

### Altered table: `judge_sessions`

Adds one column (the table itself already exists as of migration 0028):

```sql
ALTER TABLE judge_sessions ADD COLUMN token_hash text;
```

A separate migration then backfills nothing (no existing rows carry a token to migrate — the column starts nullable and new rows always set it) and a later migration may tighten it to `NOT NULL` once no session created before this spec remains valid; for this spec's scope the column is added nullable, matching "no Migration alters or drops an existing column" by only ever adding.

### Migration set (new files, one DDL statement each, numbers 0157-0161; 0156 belongs to the model-runner branch and is absent here)

| File | Statement |
|---|---|
| `0157_create_table_judge_invitations.sql` | `CREATE TABLE judge_invitations (...)` above |
| `0158_alter_judge_sessions_add_token_hash.sql` | `ALTER TABLE judge_sessions ADD COLUMN token_hash text;` |
| `0159_idx_judge_invitations_code_hash_uidx.sql` | `CREATE UNIQUE INDEX ASYNC judge_invitations_code_hash_uidx ON judge_invitations (code_hash);` |
| `0160_idx_judge_sessions_token_hash_uidx.sql` | `CREATE UNIQUE INDEX ASYNC judge_sessions_token_hash_uidx ON judge_sessions (token_hash);` |
| `0161_grant_judge_invitations_round_op.sql` | `GRANT SELECT, INSERT, UPDATE ON judge_invitations TO poppy_round_operation;` (the existing role; `judge_sessions` and `ballots` grants to that role already exist, and the new column falls under the existing table grant) |

Seeding writes judge invitations through the same role the seed module already uses for `invitations`; if that role differs from `poppy_round_operation`, the same one-line grant is added for it in this file's sibling, one statement per file.

No trigger, no PL/pgSQL, one statement per file, matching the pattern of migrations 0068 and 0087 already in the set. No migration file names an AWS ARN.

### Ballot rows for practice (no new table)

A practice ballot is an existing `ballots` row:

| Column | Value |
|---|---|
| `evidence_class` | `'judge'` |
| `seat_id` | `NULL` |
| `entry_index` | `NULL` |
| `judge_session_id` | the judge session's id |
| `guest_session_id` | `NULL` |
| `pair_id` | the practice pair's id |
| `task_id`, `workflow_id` | from the practice pair |
| `seq` | `MAX(seq) + 1` over the whole `ballots` table, same sequence counted ballots use |

This already satisfies `ballots_evidence_consistency_check` (migration 0030) with no constraint change.

### Practice pairs live in `sealed.pairs`

A practice pair is a `sealed.pairs` row like a counted pair, with `seat_id` and `entry_index` both `NULL` (already allowed by `pairs_entry_index_null_iff_seat_null`) and its `id` set to the deterministic `hash(practiceSeed, judgeSessionId, taskId)` described under "Deriving a practice pair id" above, rather than a random id from `idSource`, where `taskId` is chosen by sorting the Practice_Set's task ids by `hash(practiceSeed, sessionId, taskId)` and taking the first one with no Practice_Ballot for this session. No new table, no new column. This keeps repeated X3 calls idempotent (Requirement 3.6) without a `judge_practice_pairs` table.

## Error Handling

| Condition | Problem | Status |
|---|---|---|
| Unknown / used / expired invitation code (voter or judge) | `not-found` | 404 |
| Judge token on V2-V5 or the Reveal_Route | `forbidden` | 403 |
| Voter token on X3 or X4 | `forbidden` | 403 |
| No token or unrecognised token on X3/X4 or V2-V5/Reveal | `unauthorized` | 401 |
| Judge session's round differs from the path round | `forbidden` | 403 |
| X3 called with no Practice_Pair available for the arena | `not-found` | 404 |
| X3 called when this Judge_Session has a Practice_Ballot for every task of the Practice_Set | `not-found` ("You have seen every practice pair.") | 404 |
| X4 ballotToken/pairId not matching a stored practice pair of the session | `not-found` | 404 |
| X4 ballotToken already recorded with a different choice | `conflict-round-state` (`token-recorded-with-different-choice`) | 409 |
| X4 body with an unknown field | `validation-error` | 422 |
| Any new response found to hold a forbidden key by the scanner | `internal-error` | 500 |

Every one of these reuses an existing `ProblemName` and existing `problemBody`/`sendProblem` machinery (`core/services/api/src/problem.ts`) — no new problem type is added.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: X3 is idempotent, advances only on a vote, and exhausts in a fixed per-session order

For any Judge_Session and any sequence of X3 calls with no intervening X4 call, every call derives the same deterministic `sealed.pairs` id from `practiceSeed`, the session id and the next unvoted task id (per the session's own `hash(practiceSeed, sessionId, taskId)` sort), finds the same existing row, and returns the same `pair` and the same `ballotToken` as the first call; once X4 records a Practice_Ballot for that pair, the next X3 call for the same session returns the following pair in that sorted order and never the pair just answered; once a Practice_Ballot exists for every task in the session's sorted order, X3 returns `not-found` with the detail "You have seen every practice pair."; and for any two distinct Judge_Sessions over the same Practice_Set with at least two tasks, the sessions' sorted task orders differ with overwhelming probability (the sort key mixes in each session's own id).

**Validates: Requirements 3.6, 3.7, 3.8, 3.9**

### Property 2: A practice pair is well-formed and comes only from this arena's practice set

For any Judge_Session whose arena has at least one retired, `practice`-class task set with stored runs for its tasks, X3 returns a `NextPracticePairResponse` whose `pair` and `ballotToken` are well-formed, and whose task id, both output ids, and both outputs trace only to that practice set's tasks and the stored runs of this arena's workflows and baseline — never to a task, output or run of any Counted_Set. No task set that is not retired or not of class `practice` can produce a pair.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4**

### Property 3: Caller-class separation holds for every route

For any live Judge_Token on V2, V3, V4, V5 or the Reveal_Route, and for any live Voter_Token on X3 or X4, the request is refused with `forbidden` and status 403; for any request to X3 or X4 with no bearer token or a token matching no live judge session, the response is `unauthorized` with status 401; and for any Judge_Session bound to round A, a request to X3 or X4 naming a different round B in the path is `forbidden` with status 403.

**Validates: Requirements 2.2, 2.3, 2.4, 2.5**

### Property 4: Not-found is byte-identical across unknown, used and expired codes

For any code that is unknown to both `invitations` and `judge_invitations`, any code already redeemed, and any code whose session/invitation has expired, V1's response body is byte-for-byte identical (the shared `Not_Found_Body`).

**Validates: Requirements 1.4**

### Property 5: A practice ballot is idempotent on its token and reveals the workflow's output

For any Judge_Session and any practice pair it holds, submitting a valid ballot records exactly one new row in `ballots` with `evidence_class = 'judge'`, and the response's `reveal.workflowOutputId` equals the output id of the side the engine assigned to the workflow for that pair, independent of which side the judge chose; resubmitting the same ballotToken with the same choice returns the same response and records no second ballot, while resubmitting it with a different choice returns `conflict-round-state` with status 409; and any ballotToken or pairId not matching a stored practice pair of the calling session returns `not-found` with status 404.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 6.1**

### Property 6: The reveal shows exactly the caller's own counted ballots, and only once the round and seats allow it

For any round that has not ended, or any voter holding at least one unfinished seat, the Reveal_Route returns `{ available: false }`; for any voter whose seats are all finished in a round that has ended, it returns `available: true` with one entry per the caller's own Counted_Ballot, each entry's `pairId` and `choice` matching the stored ballot and its `workflowOutputId` matching the output id the engine assigned to the workflow's side of that pair — and no entry for any other voter's ballot or any Practice_Ballot.

**Validates: Requirements 5.2, 5.3, 5.4, 5.5**

### Property 7: Practice ballots never enter round state, verdict selection, or change other rows

For any round holding any mix of counted and practice ballots, the `RoundState` `loadRound` restores, and the input `selectVerdictBallots` receives, contain no ballot with `evidence_class = 'judge'`; and recording a new practice ballot leaves every seat row, every other round-state-derived value, every verdict row and every listing unchanged except for the one new ballot row itself.

**Validates: Requirements 6.2, 6.3**

### Property 8: `workflowOutputId` stays forbidden everywhere except its two documented exceptions

For any schema id other than `PracticeBallotResponse` or `RevealResponse`, and any path within it, a key named `workflowOutputId` is reported as forbidden by the scanner; for those two schema ids, it is allowed only at exactly the declared paths (`reveal.workflowOutputId` and `ballots[].workflowOutputId` respectively) and forbidden everywhere else within them too. This also covers `NextPracticePairResponse`, `PracticeBallotResponse` and `RevealResponse` passing the scanner cleanly.

**Validates: Requirements 3.7, 5.7, 10.2**

## Testing Strategy

**Unit / example tests** (Vitest):
- V1 still returns `role: 'voter'` for an existing voter code (regression, Requirement 1.6).
- For any unused, unexpired Judge_Invitation, redeeming it through V1 creates exactly one Judge_Session whose `round_id` equals the invitation's `round_id`, with `role` returned as `'judge'` (Requirements 1.1, 1.2).
- The stored `judge_sessions.token_hash` equals `sha256(token)` for a freshly issued judge token, and no row anywhere stores the raw token (Requirement 1.3).
- Concurrent double-redemption of one judge invitation creates exactly one session (Requirement 1.5) — run against the Docker Postgres suite with two real concurrent connections, the same way the data-model spec's seat race tests run.
- X4 with an unknown body field returns `validation-error` 422 (Requirement 4.6).
- X3 returns `not-found` when the arena has no retired practice set (Requirement 3.5).
- The Reveal_Route returns a well-formed `RevealResponse` instance for a fresh voter session (Requirement 5.1).
- Seeding with practice task bodies and a judge code count creates one retired, `practice`-class `task_sets` row, exactly N `judge_invitations` rows storing only a code hash, prints each raw code once, and creates zero `ballots` rows for that round (Requirements 9.1, 9.2, 9.3, 9.4); running the same seed input twice creates no duplicate practice set (Requirement 9.5).
- P6's response reports `arenaKind` for a seeded arena equal, byte for byte, to that arena's stored `arenas.arena_kind` value, with every existing `ArenaListResponse` member still present (Requirements 8.1, 8.2).
- Each new migration file parses to exactly one DDL statement, uses `CREATE INDEX ASYNC` where it creates an index, defines no trigger, and contains no `arn:aws` string (Requirements 7.2, 7.3, 7.4).
- The new judge/practice write paths run through the db package's retry helper (Requirement 7.6).
- `openapi.json` regenerates with every existing path, member and problem type still present (Requirement 10.3).
- The new schemas and routes for X3, X4 and the Reveal_Route exist and validate against representative instances (Requirement 10.1).

**Property tests** (fast-check, `numRuns` at least 100, tagged `"Feature: practice, Property N"`):
- One test per property above (Properties 1-8), built from the existing generators for invitations, sessions, rounds, seats, ballots and task sets already used by `core/packages/contract/test/*.property.test.ts` and `core/packages/engine/src/*.property.test.ts`, extended with generators for judge invitations/sessions and practice task sets.
- Property 7 and Property 6 reuse the existing `loadRound`/`selectVerdictBallots` fixtures from the data-model spec's test setup, adding generated practice ballots into the mix.
- Property 8 extends the existing `guard.property.test.ts` pattern (`core/packages/contract/test/guard.property.test.ts`), adding `PracticeBallotResponse` and `RevealResponse` to the set of schema ids it already sweeps.

Unit tests cover the remaining examples and edge cases; the eight properties above carry the universal-input coverage, per the project's testing strategy.
</content>

