# Design Document

## Overview

arena-core is the blind-vote engine of poppy. It lives in `core/packages/engine` and is a library of pure TypeScript functions. It does no I/O. It makes no network call, no database call, no file read and no clock read. It uses no ambient randomness.

Everything the engine needs comes in as an argument: the current time, the round deadline, the seat deadlines, the seed, the id source, the hash commitments, and the full ballot history. Everything it produces is a return value. The caller (the API, the worker or the browser) stores state and passes it back in. Given the same arguments, the engine returns the same values in the browser and on the server.

Scope follows the requirements document. The rating fit and intervals belong to the rating-engine spec. HTTP routes belong to the api-contract spec. Storage belongs to the data-model spec. The engine produces the Verdict input. It does not compute the Verdict.

## Design principles

- **Pure functions over values.** Each operation takes a state value and returns a new state value plus a result or an error. No operation changes its input.
- **Time and seed are arguments.** Every operation that depends on time takes `now`. Every operation that draws chance takes a Seeded_Generator. A missing seed is a validation error (Requirement 2.7).
- **Seed secrecy (Requirements 1.3, 13.1 to 13.4).** The seed behind side assignment is server-only. No output of the side-assignment generator, and nothing computed from it except the final left and right placement, appears in any voter-facing value. It never appears in a Pair_View, in any voter-facing value, or in anything the browser build receives for a counted round. Practice pairs in the browser use their own separate seed, which has no link to any counted-round seed.
- **Opaque ids are not drawn from the generator (Requirements 1.3, 13.1).** Voter-visible ids come from a separate `IdSource` that the caller passes in. The engine never derives an opaque id from the Seeded_Generator.
- **The client sends choices, not facts.** A voter submits only `pairId`, `ballotToken` and `choice`, plus its session. The caller fills every other ballot field from its own stored records and the private mapping, never from the client (Requirements 13.5 to 13.7).
- **Machine codes, not display text.** `roundStatus` returns codes. The UI maps them to words.
- **Recompute from history.** Tallies and round state come from the full ballot history passed in. The engine holds no running total (Requirement 9).
- **Errors are values.** Operations return `Result<T, EngineError>`. They do not throw for expected failures.
- **No word that names an app.** Source, fixtures, tests and comments use neutral terms (Requirement 11.6).
- **No sealed text.** Source and fixtures hold only hash commitments for sealed tasks (Requirements 10.5 and 11.7).

## Architecture

Modules inside `core/packages/engine/src`, each a set of pure functions:

| Module | Job | Requirements |
|---|---|---|
| `random` | Seeded_Generator: a small deterministic generator built from a seed. No `Math.random`. | 2, 11.4 |
| `plan` | Validate a Round_Plan, apply defaults, build the seat schedule. | 3 |
| `blinding` | Build Pair_Views and the separate private mapping. Serialize and parse. | 1 |
| `sides` | Assign Side_Labels from the generator, balanced within a seat. | 2 |
| `seats` | Seat requests, seat rules, seat close, Filled_Seat marking. | 4 |
| `ballots` | Validate and record ballots, idempotence, conflict, Choice to Arm translation. | 5 |
| `evidence` | Evidence_Class tagging and Verdict input filtering. | 6 |
| `exclusion` | Frozen Exclusion_Rules and seat exclusion decisions. | 7 |
| `release` | Seat release and Replacement_Seat creation. | 12 |
| `round` | Round_State derivation, deadline close, one-time Verdict gate. | 8 |
| `tally` | Tallies per workflow and per task from full history. | 9 |
| `heldout` | Task_Set protection, creator-facing redaction, Practice_Pair rules. | 10 |

Data flow for one round:

1. The caller builds a Round_Plan and calls `plan` to validate it and get a seat schedule.
2. The caller calls `blinding` and `sides` on the server. `blinding` takes an IdSource for the opaque ids. `sides` takes a seed for the placement. Only the Pair_Views go to voters. The seed stays on the server.
3. Voters send a VoterBallotSubmission. The caller builds the full Ballot from its own records and the private mapping, then calls `ballots` and `seats` with the stored history and `now`. The engine returns the new history or an error.
4. The caller calls `round` with the state (which holds the round deadline) and `now` to get the status code (`open`, `complete` or `closed`). When the code is `complete`, the caller may request the Verdict gate once.
5. The gate returns the Verdict input. The rating-engine computes the Verdict from it.

## Components and interfaces

The sketches below show the shape of the interfaces. They are not final signatures.

```ts
type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

type Choice = 'left' | 'right' | 'tie';
type EvidenceClass = 'counted' | 'judge' | 'guest';

// Supplied by the caller. Each call returns a new unguessable id. The server backs it
// with a cryptographically secure random source. The engine never makes ids itself.
type IdSource = () => string;

interface RoundPlan {
  workflowsPerArena: number;
  tasksPerWorkflow: number;
  countedBallotsPerTaskPerWorkflow: number;
  seats: number;
  ballotsPerSeat: number;
  tasksPerWorkflowPerSeat: number;
}

// Voter-facing. No arm, creator, workflow, model, baseline or side field.
interface PairView {
  pairId: string;          // opaque
  leftOutputId: string;    // opaque
  rightOutputId: string;   // opaque
  leftOutput: string;
  rightOutput: string;
}

// Which side of a pair is the workflow and which is the plain model. Server-only.
type Arm = 'workflow' | 'baseline';

// Server-only. A separate type from PairView. (Requirement 13.6)
interface PrivateMapping {
  pairId: string;
  left: Arm;
  right: Arm;
  workflowId: string; // server-only; the caller uses it to build the Ballot for this pairId (Requirement 13.6)
  taskId: string; // server-only; the caller uses it to build the Ballot for this pairId (Requirement 13.6)
}

// What the client sends (Requirements 13.5 to 13.8). Nothing else is read from the client.
// The session identifies the voter. It is handled by the caller and is not a Ballot field.
interface VoterBallotSubmission {
  pairId: string;          // opaque id from the Pair_View the voter saw
  ballotToken: string;     // opaque, unique per submission
  choice: Choice;
}

// The server-side record. The caller builds it; the client never sends it.
interface Ballot {
  ballotToken: string;     // from the client
  pairId: string;          // from the client
  choice: Choice;          // from the client
  seatId: string;          // from the caller's session and seat records
  evidenceClass: EvidenceClass; // from the caller's session and seat records
  taskId: string;          // from the private mapping for pairId
  workflowId: string;      // from the private mapping for pairId
}
```

Where each Ballot field comes from:

| Field | Source |
|---|---|
| `ballotToken`, `pairId`, `choice` | The client, in the VoterBallotSubmission. |
| `seatId` | The caller's stored seat record for the session's Study_Identity. |
| `evidenceClass` | The caller's stored record of the session: a counted seat holder, a judge or a guest. |
| `taskId`, `workflowId` | The caller's private mapping for `pairId`. |

The caller rejects a submission that carries any field other than these (Requirement 13.8). It also rejects a submission whose `pairId` is not in the private mapping for that seat, before it calls the engine (Requirement 13.9). The engine still validates the Choice, the Evidence_Class and the seat rules on the finished Ballot (Requirements 4.6, 4.7, 5.2 and 6.7). A client cannot choose its own seat, task, workflow or evidence class.

Key operations:

- `validatePlan(partial) -> Result<RoundPlan, PlanError>`: applies the defaults, checks Requirements 3.3 to 3.5, 3.9, 3.10 and 3.13, and names the failing check and values. Checks run in this order: `positive-integer` field checks; the cap of 4 tasks per workflow per seat (`per-seat-cap`), which runs before the arithmetic; `distinct-tasks-per-seat` (workflows per arena x tasks per workflow per seat must be at most tasks per workflow, because all workflows of a Round share one Task_Set and a Seat cannot hold pairwise different tasks otherwise; Requirement 3.13); then the arithmetic checks `total-ballots`, `ballots-per-seat` and `per-workflow-ballots`, with every failing check reported.
- `buildSchedule(plan, generator) -> Result<SeatSchedule, PlanError>`: assigns tasks to seats so every task of every workflow gets the planned ballot count, and no seat repeats a task.
- `buildPairView(outputs, idSource, issuedIds?) -> Result<{ view: PairView; mapping: PrivateMapping; issuedIds: ReadonlySet<string> }, ValidationError>`: `outputs` carries the left and right Arm, the two output texts, and the server-side `workflowId` and `taskId`. The `workflowId` and `taskId` are written only into the mapping and never into the view (Requirement 13.6). An output text that contains the pair's `workflowId` or `taskId` is rejected with a ValidationError whose details are `{ field: 'leftOutput' | 'rightOutput', reason: 'contains-private-id' }` and never the text or the id, and no id is drawn. Other self-description in an output text is out of scope for the engine. `issuedIds` is the round's already-issued ids. A repeated, already-issued or empty id is rejected without retrying the IdSource. The returned `issuedIds` is a new set that adds the three ids. It draws `pairId`, `leftOutputId` and `rightOutputId` from the IdSource, never from the Seeded_Generator and never from workflow, creator or Arm. It takes no seed and no generator, so neither can reach the view or the mapping (Requirements 1.3 and 13.1). Side placement is a separate step, `assignSides`, whose only product that reaches a voter is the final left and right placement of the outputs.
- `assignSides(seat pairs, generator) -> Result<SideAssignment, ValidationError>`: balances the workflow Arm across left and right overall and within each workflow.
- `createRoundState(plan, schedule, workflowIds, taskIds, roundDeadline) -> Result<RoundState, PlanError | ValidationError>`: the plan is validated with `validatePlan`, and its PlanError is returned unchanged. W (workflows) and T (the shared Task_Set size) come from the plan, never from the schedule. The schedule must match the plan: exactly S seats whose seatIndex values are exactly 0..S-1 with no duplicates, every entry's workflowIndex in 0..W-1 and taskIndex in 0..T-1, each seat holding ballotsPerSeat entries with tasksPerWorkflowPerSeat entries for each of the W workflows and no taskIndex twice across any workflows, a total of W x T x countedBallotsPerTaskPerWorkflow ballots, and every (workflowIndex, taskIndex) pair, pairs with no entry included, appearing exactly countedBallotsPerTaskPerWorkflow times across all seats. A mismatch is a ValidationError with details `{ field: 'schedule', reason }`, where reason is one of `not-a-schedule`, `seat-count-mismatch`, `seat-index-out-of-range`, `duplicate-seat-index`, `index-out-of-range`, `ballots-per-seat-mismatch`, `tasks-per-workflow-per-seat-mismatch`, `duplicate-task-in-seat`, `total-ballots-mismatch` or `task-quota-mismatch`, checked in that order. The caller supplies the Round_Deadline, a required finite number that is stored in the state at creation (Requirement 8.9), and the round's workflow ids (length W) and the ids of the shared Task_Set (length T). Each id is a non-empty, unique string, and a bad list is rejected. Each seat's schedule is resolved to (workflowId, taskId) pairs (Requirement 4.12).
- `requestSeat(state, studyIdentity, now, seatDeadline) -> Result<{ state: RoundState; seat: SeatState }, SeatError>`: assigns seats in schedule order (the first unassigned seat). The caller supplies the Seat_Deadline, a required finite number that is stored on the seat (Requirement 12.6). A missing one is a ValidationError with details `{ field: 'seatDeadline', reason: 'missing' }`, and one that is not a finite number has reason `invalid`. A repeat request by the same Study_Identity returns its existing seat with the state unchanged (Requirements 4.1 and 4.2). Seat ids come from the schedule index and are server-only, never shown to a voter. When no seat is available it returns a SeatError (Requirement 4.8).
- `closeSeat(state, seatId, now) -> Result<{ state: RoundState; outcome }, SeatError>`: closes a seat at Seat_Close. It uses only the Seat_Deadline stored on the seat, so no caller can pass a different deadline, and a late ballot cannot reach a Filled_Seat (Requirements 4.9 to 4.11).
- `recordBallot(state, ballot, now) -> Result<RoundState, BallotError>`: takes the server-side Ballot, never a VoterBallotSubmission. It is internal to the package and is not exported from the package entry point, so a counted ballot cannot skip the seat rules. The package.json `exports` map has one key, `"."`, so a subpath import such as `@poppy/engine/src/ballots.ts` is refused by the resolver and the internal modules cannot be reached.
- `recordSeatBallot(state, ballot, now) -> Result<RoundState, SeatError | BallotError>`: the only ballot writer the package entry point exports. It records a ballot through `recordBallot`, then applies the seat rules to a new counted ballot. The rules are the scheduled-entry check (Requirement 4.12), the cap of 4 counted ballots per seat per workflow (Requirement 4.6), and no repeated task in a seat (Requirement 4.7). Judge and guest ballots skip the seat rules. Errors name a field and a reason and never an id.
- `translateRecordedBallot(state, ballotToken, mapping) -> Result<ArmResult, ValidationError>`: the only translation the package entry point exports. It looks up the recorded ballot by token and translates its Choice with the private mapping, so translation runs only after recording (Requirement 5.6). The helpers `translateChoice` and `armResultToChoice` are internal to the package.
- `excludeSeat(state, seatId, reason, now) -> Result<RoundState, ExclusionError>`: excludes one whole seat for a reason in the frozen rule list. Exclusion is decided at Seat_Close (Requirement 7.9), so a seat whose counted ballots do not cover its whole schedule is refused with `{ field: 'seat', reason: 'seat-not-complete' }` and nothing changes.
- `advance(state, now) -> Result<RoundState, EngineError>`: applies seat-deadline releases and the round-deadline close. Every operation (`requestSeat`, `recordSeatBallot`, `excludeSeat`, `closeSeat`, `createReplacementSeat` and the rest) calls it first and works on the state it returns. It fails on a state not built by the engine or on a `now` that is not finite.
- `roundStatus(state, now) -> Result<RoundStatus, EngineError>`, where `RoundStatus` is `'open' | 'complete' | 'closed'`: machine codes, mapped to display words in the table below. The Round_Deadline is read from the state, not passed in.
- `requestVerdictInput(state, now) -> Result<{ state: RoundState; record: VerdictRequestRecord }, VerdictGateError>`: the engine is pure, so the request record is stored in the returned state (`state.verdictRequest = { requestedAt: now, input }`), and the call returns both. `input` is the Verdict input, the Counted_Ballots of the Filled_Seats (`{ ballots }`), which is exactly the planned total on a complete round (Requirement 8.8). The first request on a `complete` round stores the record (8.4). A later request returns the stored record and the same state, computes nothing new and does not store its `now` (8.6). A request on an `open` or `closed` round, at the closing time or later, returns a VerdictGateError whose details are `{ status: 'open' | 'closed' }` (a status code, never display text, and never an id, a choice or an Arm) and stores nothing (8.5, 8.12). A round that completed before the Round_Deadline can still be requested after it (8.13). `restoreRoundState` accepts an optional `verdictRequest` and validates it (`verdictRequest.requestedAt` a finite number, `verdictRequest.input.ballots` an array of valid recorded ballots), refusing a bad one with `{ field, reason }`, so the record survives a JSON round trip. It accepts the record only for the restored state itself: the round must be complete and not closed (else `{ field: 'verdictRequest', reason: 'round-not-complete' }`), and `input.ballots` must be exactly the Counted_Ballots that `selectVerdictBallots` returns for that state, same records in the same order (else `{ field: 'verdictRequest.input', reason: 'input-mismatch' }`). A stale record or one from another round is refused, so the Verdict input stays the round's planned Counted_Ballots (8.8). Details never hold an id, a choice or an Arm.
- `tally(history, state) -> Result<Tally, EngineError>`: counts the Counted_Ballots of Filled_Seats once per ballotToken, using the private mapping that `history` supplies for each. Only the tokens of those counted ballots are read from `history`: entries for other tokens, such as guest or judge tokens, are ignored even when they conflict. Each history entry's ballotToken and mapping, and each of a selected mapping's five fields, are read once as own data properties, so no getter is ever called; a getter or setter on any of them is refused with `{ field: 'history', reason: 'mapping-invalid' }`. Each selected mapping is copied once into a plain frozen object, and that copy is used for the shape check, the duplicate comparison and the translation. Each mapping is shape-checked before it is stored or compared, and each counted ballot is translated as the exact record that `selectVerdictBallots` selected, after checking that the mapping belongs to it. It fails with a ValidationError whose reason is `state-not-frozen` for a state the engine did not build, or, on field `history`, `mapping-missing` for a counted ballot with no entry, `mapping-invalid` for a mapping of a counted token that is not an object with string ids and arms, and `mapping-conflict` for two different mappings under one counted token. A mapping that does not belong to its ballot returns the error from the translation unchanged. Details never hold a choice or an Arm.
- `isRetired(taskSet, hash) -> boolean`: the only test of retirement. `hash` is `(text: string) => string`, passed in by the caller, so the engine imports no crypto module. The engine holds a Task_Set as `{ id, commitments: [{ taskId, commitment }], sealedBodies?, retirement? }`, where `commitment = hash(body)`; sealed text is never in source or fixtures (Requirement 10.5). A retirement marker is `{ taskSetId, revealed: [{ taskId, body }] }` and is valid only when all of these hold: the set has an id and at least one commitment with distinct task ids; `marker.taskSetId` equals the set's `id`; the marker reveals exactly one non-empty body for every committed task and none for any other task; and `hash(body)` equals the held commitment for every revealed body. Anything else is not retired (Requirement 10.7): no marker, a marker for another set, a missing, extra or repeated body, a hash mismatch, a hash that throws or returns a non-string, or a malformed value. Fields are read as own data properties, so no getter is called.
- `redactForCreator(taskSet | taskSets, output, hash) -> Result<CreatorFacingOutput, EngineError>`: fails closed (10.6). For every set that is not retired, `hash(body)` of each `sealedBodies` entry must be a commitment of that set, and together they must cover every commitment of the set. No `sealedBodies` (absent or empty) gives a HeldOutError with details `{ reason: 'sealed-bodies-missing' }`. Bodies that are given but do not cover the commitments (a body that hashes to no commitment, only some commitments covered, a hash that throws or returns a non-string) give `{ reason: 'sealed-bodies-mismatch' }`. The details never hold a body, a commitment or an id. Otherwise it returns ok with a fresh copy of `output` (JSON-shaped data: strings, numbers, booleans, null, arrays and plain objects; accessors are skipped, a cycle becomes null). A set for which `isRetired` is true leaves its bodies as they are (10.2). For every other set, no body may remain anywhere in the output (10.1, 10.6, 10.7). How a body is matched: the bodies to keep out are the set's `sealedBodies` (run-time input) and the bodies named by its marker, even an invalid marker. Every string in the output, object keys included, is searched for each body, ignoring case and treating each whitespace run as one space. Each matched span is replaced by the fixed text `[held-out task body removed]`. A `body` key on an object whose `taskId` is a task of a set that is not retired is dropped. Limits: the engine finds a body quoted word for word, up to case and whitespace. A paraphrase, a translation, changed punctuation or spelling, look-alike characters, a part of a body, and a body split over two strings are out of scope. A body the caller did not supply is an error, not a pass-through. An empty body is ignored.
- `buildPracticePair(request, taskSet, generator, idSource, hash, issuedIds?) -> Result<PracticePair, EngineError>`: `request` is `{ taskId, workflowId, workflowOutput, baselineOutput }`. A set that is not retired (as `isRetired` defines) gives a HeldOutError with details `{ reason: 'task-set-not-retired' }`, checked first so such a set does not say whether it holds the task. A task that is not in a retired set gives `{ reason: 'task-not-in-set' }` (10.3, 10.4). The body comes from the validated marker. Sides come from the generator through `assignSides`, and ids from the IdSource through `buildPairView`, so their ValidationErrors pass through. `PracticePair` is the `BuiltPair` plus `taskBody`. The error details never hold a task body, a commitment or an id.

### Round status codes

`roundStatus` returns a machine code. The UI shows the display words. The requirement wording stays as written.

| Code | Meaning | Requirement state | UI words |
|---|---|---|---|
| `open` | Not every Active_Seat is a Filled_Seat and the Round_Deadline has not passed. | `not enough votes yet` (can still change) | "not enough votes yet" |
| `complete` | Every Active_Seat is a Filled_Seat. Final. | complete | "complete" |
| `closed` | The Round_Deadline passed and the round was not complete. Final. | `not enough votes yet` (final) | "not enough votes yet" |

The words "not enough votes yet" are display text for `open` and `closed`. Neither code is a loss for any workflow. Error values carry the code, not the display text.

## Data models

State values the caller stores and passes back. A new state shares records with the state it came from, so the engine freezes every record and array it creates in a round state (the state, its ballot history, each recorded ballot and Ballot, its seats, each seat and its scheduled entries) before returning it, and the types mark these fields readonly. A change through a later state cannot reach an earlier one.

A state that was stored and read back, for example through JSON, has lost its freezes. `restoreRoundState(value) -> Result<RoundState, ValidationError>` validates the full shape of such a value (the `roundDeadline` field is required and must be a finite number; otherwise the error details are `{ field: 'roundDeadline', reason: 'not-a-finite-number' }`) (every recorded ballot and Ballot, every seat and scheduled entry; every assigned seat must carry a finite `seatDeadline`, else `{ field: 'seats.seatDeadline', reason: 'missing' }` or `not-a-finite-number`), deep-copies only the known fields and deep-freezes the copy. It copies plain data values only: a getter or setter on a known field or an array slot is refused with reason `accessor-property`. The ballots, the seats and each seat's scheduled entries are copied slot by slot into fresh arrays, and a missing slot (an array hole) is refused with reason `missing-array-slot`. Two seats with the same seatId are refused with details `{ field: 'seats.seatId', reason: 'duplicate-seat-id' }`. Each exclusion rule is copied through the same own-data-property check, so a getter on a rule field is refused with reason `accessor-property` and is never called. A state the engine could never produce is refused too, with a field and a reason and never an id or a value: two recorded ballots with one ballotToken (`ballots.ballotToken`, `duplicate-ballot-token`); a seat with an empty schedule (`seats.ballots`, `empty-schedule`) or schedules of different lengths (`schedule-length-mismatch`); an unassigned seat that is not open (`seats.status`, `unassigned-seat-not-open`); a counted ballot whose seat does not exist (`ballots.seatId`, `seat-not-found`) or is unassigned (`seat-not-assigned`), or that has no unused scheduled entry in its seat (`ballots`, `not-in-seat-schedule`); a filled seat whose counted ballots do not cover its whole schedule, one per entry (`seats.status`, `filled-seat-incomplete`); and a `replacesSeatId` that names no seat (`seats.replacesSeatId`, `seat-not-found`), a seat that is not released (`seat-not-released`), a seat that is not earlier in the stored seats array than the replacement, which includes the seat itself (`not-an-earlier-seat`, so a replacement cycle cannot be stored, because the engine appends a replacement after the seat it replaces), a released seat that already has a replacement (`duplicate-replacement`), a replacement whose seatId is not `replacesSeatId` + `-r`, the id `createReplacementSeat` gives (`not-a-replacement-id`, so an original seat with the same schedule cannot pose as a replacement), or a released seat with another schedule (`seats.ballots`, `replacement-schedule-mismatch`); a seat whose seatId is another stored seat's id + `-r` but that has no `replacesSeatId` (`seats.replacesSeatId`, `not-a-replacement-id`); and a counted ballot whose `recordedAt` is at or after its seat's `seatDeadline` or at or after the state's `roundDeadline` (`ballots.recordedAt`, `after-deadline`), because the live writer refuses a ballot at those times. A stored state whose seats are all filled with an empty ballot history is therefore refused. The RoundState holds the validated Round_Plan in its `plan` field: `createRoundState` stores it, frozen with the state, and it is missing only on a state with no seats, such as the one `emptyRoundState` builds. `restoreRoundState` requires the plan whenever the state has any seat and checks the seats against it (Requirement 12.12). The plan is copied from own data properties and validated with `validatePlan` (a missing plan is refused with `{ field: 'plan', reason: 'missing' }`, a missing plan field with `{ field: 'plan.<field>', reason: 'missing' }`, an invalid plan with `{ field: 'plan', reason: <plan check> }`). A state with no seats and no plan is accepted, since no counted ballot can exist without a seat, so an `emptyRoundState` state survives a JSON round trip. After the consistency checks above, the seats that no other seat replaces must number exactly `plan.seats` (`seats`, `seat-count-mismatch`); every schedule must hold `plan.ballotsPerSeat` entries (`seats.ballots`, `plan-length-mismatch`); those seats must hold the planned total W x T x countedBallotsPerTaskPerWorkflow (`seats.ballots`, `planned-total-mismatch`); their schedules must pass `checkSchedule`, the same plan-against-schedule check that `createRoundState` runs, with a mismatch refused as `{ field: 'seats.ballots', reason: <checkSchedule reason> }` (for example `task-quota-mismatch` when one task is over its quota, or `duplicate-task-in-seat`); and across all seats, released and replaced ones included, each workflowIndex must name one workflowId and each taskIndex one taskId (`seats.ballots.workflowId` or `seats.ballots.taskId`, `index-id-mismatch`). Callers must pass every transition a state returned by `restoreRoundState` or built by an engine function (`emptyRoundState`, `createRoundState`, `requestSeat`, `recordSeatBallot`). The engine keeps these states in a WeakSet and has no structural fallback, because a frozen object can still hold a getter whose value changes. A transition (`requestSeat`, `recordSeatBallot`) refuses any other state, even a deeply frozen one, with a ValidationError whose details are `{ field: 'state', reason: 'state-not-frozen' }`.

`createRoundState` reads the caller's schedule and both id lists once, at entry, into one plain snapshot. Every schedule and id-list check runs on that snapshot, and the state is built from the same snapshot, so a getter cannot pass the checks with one value and build the state with another.

- **RoundState**: plan, frozen Exclusion_Rules, seats (with status), ballot history, the required round deadline (stored at creation), an optional `closed` field (set to `true` by `advance` when the Round_Deadline passed while the round was not complete), and an optional verdict request record.
- **SeatState**: seat id, Study_Identity, scheduled entries held as (workflowId, taskId) pairs and resolved from the round's workflow ids and task ids (Requirement 4.12), Seat_Deadline, status, and `replacesSeatId` when it is a Replacement_Seat.
- **Seat status**: `open`, `filled`, `excluded` or `released`. A seat is `released` when it was excluded or when its Seat_Deadline passed before all its ballots were cast.
- **Exclusion record**: seat id and the Exclusion_Rule that applied (Requirement 7.8).
- **Verdict request record**: the Verdict input and the time of the request. A later request returns this record (Requirement 8.6).
- **Commitment**: the hash of a sealed task. Sealed text never appears in these values.

## Key design decisions

**Round_State is derived, with one exception.** Status comes from the seats, the history, `now` and the round deadline. The only stored fact is the close: once a round has closed or completed, the engine marks it final and rejects every later change (Requirements 7.10, 8.7, 8.14 and 12.11). This keeps the final state stable even if the history is replayed.

**One sweep before every operation.** `advance(state, now)` releases seats whose Seat_Deadline passed and closes a round whose Round_Deadline passed. Putting this in one function keeps deadline handling in one place and makes it testable on its own.

**Exclusion is decided at seat close.** A seat reaches Seat_Close when all its ballots are cast or its Seat_Deadline passes. The engine evaluates the Exclusion_Rules at that point, on inputs that hold no Choice and no Arm result, before the seat can become a Filled_Seat (Requirements 7.5, 7.9 and 4.9).

**Release creates a replacement.** When a seat is excluded or its deadline passes, the engine marks it released and creates one Replacement_Seat with the same scheduled ballots. The caller supplies the new Study_Identity and the new Seat_Deadline. The engine rejects a Study_Identity that holds or held any seat in the round (Requirements 12.4 and 12.5). Released ballots stay in the history but never enter the Verdict input.

**Verdict gate returns input, not a verdict.** The gate returns the Verdict input once for a complete round. The rating-engine computes the Verdict from that input. The caller stores the result against the verdict request record.

**Idempotence by token.** A ballot with a known Ballot_Token and the same Choice is a no-op. The same token with a different Choice returns a conflict error and keeps the first ballot (Requirement 5.5).

**Opaque ids come from a separate id source.** Pair ids and output ids are drawn from an `IdSource` that the caller passes in, never from the Seeded_Generator. The server backs the IdSource with a cryptographically secure random source, so an id cannot be guessed and cannot be derived from the workflow id, creator or Arm (Requirements 1.3 and 13.1). The Seeded_Generator is a small 32-bit generator. If ids came from it, a voter who saw a few ids could search all 2^32 states and then predict the side of every pair. Keeping the two sources apart means ids reveal nothing about the generator state. The engine stays free of I/O, because the IdSource is an argument, and the engine's own code has no ambient randomness.

**The seed stays on the server.** For a counted round, the caller creates the generator on the server, builds the Pair_Views and the private mapping there, and sends only the Pair_Views to the browser. The seed and the generator state never leave the server. No output of the side-assignment generator, and nothing computed from it, appears in a voter-facing value, except the final left and right placement of the two outputs. If the seed leaked, a reader could rebuild the side assignment. For practice pairs, the browser may build pairs itself, using a practice seed that is separate from every counted-round seed and that is not derived from one, and an IdSource of its own. **Requirements 1.3 and 13.1 to 13.4.**

## Error handling

All expected failures are values in `EngineError`. Each error has a code, a message and the values involved.

| Error | Cause | Requirement |
|---|---|---|
| `PlanError` | A plan check fails or a field is not a positive integer. | 3.8, 3.9, 3.10, 3.13 |
| `ValidationError` | A missing seed, an unknown Choice, a missing or unknown Evidence_Class, or a submission with an extra field. | 2.7, 5.2, 6.7, 13.8 |
| `SeatError` | No seat available, a fifth ballot on one workflow, a repeated task, or a ballot for a released seat. | 4.6, 4.7, 4.8, 12.10 |
| `ConflictError` | The same Ballot_Token with a different Choice. | 5.5 |
| `ExclusionError` | A reason not in the frozen list, or an exclusion on a complete round. | 7.3, 7.10 |
| `VerdictGateError` | A verdict request on a round whose status is `open` or `closed`. It carries that status code. | 8.5, 8.12 |
| `HeldOutError` | A Practice_Pair for a task in a set that is not retired. | 10.4 |

## Testing strategy

- **Property tests** use fast-check with `numRuns` of at least 100. Each is tagged `Feature: arena-core, Property <N>`.
- **Example tests** cover the default plan, the 25-seat plan, and the named error cases.
- **Static checks** scan engine source, fixtures, tests and comments for a word that names an app, for sealed task text, and for an uppercase spelling of the product name (Requirements 11.6 to 11.8).
- **Purity check** fails if engine source imports a network, file system, database or clock module, or calls `Date.now`, `new Date()` or `Math.random` (Requirements 11.1 to 11.4). An ESLint rule enforces this.
- **Cross-runtime check** runs the same fixtures in Node and in a browser-like environment and compares outputs byte for byte (Requirement 11.5).
- Tests use generators for plans, seeds, seat histories and ballot histories. Generated data is synthetic and never claims to be a real vote.

## Correctness properties

A property holds for all valid inputs. Each property below is planned as one fast-check test with `numRuns` of at least 100 and the tag `Feature: arena-core, Property <N>`.

### Property 1: Blinding

For any round and any seed, no voter-facing view contains an arm, creator, workflow, model, baseline or side label. A view serialized to JSON has no field and no value that names any of them. Two inputs that differ only in those fields produce views identical except for the outputs and opaque ids.

The seed is also absent. For any seed, the serialized Pair_View and every other voter-facing value contain no seed and no generator state, in any encoding the test checks (decimal, hex and base64 of the seed). The values built for the browser for a counted round contain no seed either. A practice pair uses a practice seed that differs from, and cannot be derived from, any counted-round seed.

The ids are independent of the generator. For any two runs that use the same seed and different IdSources, the placement is identical and the ids differ. For any two runs that use the same IdSource output and different seeds, the ids are identical. No voter-facing id equals, contains or encodes any output of the generator, in the encodings above. The test also builds views with an IdSource that returns known values, and checks that every id in the view is one of those values and nothing else.

**Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.7, 13.1, 13.2, 13.3, 13.4**

### Property 2: Side assignment

For any seed, each output appears exactly once per pair. Sides come only from the seed: the same seed and inputs give the same sides, and no other source of randomness is read. Within one seat, the workflow Arm is on the left in half of the pairs (a difference of at most 1 when the count is odd), and the same holds within each workflow.

**Validates: Requirements 1.1, 2.2, 2.3, 2.4, 2.5, 2.6**

### Property 3: Ballots and tally

Recording any ballot twice gives the same state as recording it once. The counted tally equals a recount from the full history, in any order of ballots, with or without duplicates. For each workflow, left, right and tie counts sum to the number of Counted_Ballots from Filled_Seats for that workflow.

**Validates: Requirements 5.3, 5.4, 9.1, 9.3, 9.4, 9.5, 9.6**

### Property 4: Completion

Adding a ballot never makes a complete round incomplete. A request for a verdict on a round whose status is `open` returns an error that carries the code `open`, and no verdict input is produced. A round that completed before the round deadline stays `complete` after it.

**Validates: Requirements 8.1, 8.2, 8.5, 8.7, 8.13**

### Property 5: Practice isolation

Judge and guest ballots never change the counted tally, the Verdict input or a listing. Adding or removing any number of them leaves the Verdict input unchanged. Adding Counted_Ballots from a seat that is not a Filled_Seat also leaves it unchanged.

**Validates: Requirements 6.2, 6.3, 6.4, 6.5, 6.6**

### Property 6: Held-out isolation

No creator-facing output contains a task body from a Task_Set that is not retired. This includes a Task_Set whose retirement marker cannot be validated. A Practice_Pair is built only from a retired set.

**Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.6, 10.7**

### Property 7: Seat rules

No seat repeats a task, and nobody exceeds 4 counted ballots on one workflow. In a default-plan seat, the 12 task identities are pairwise different, with 4 for each of the 3 workflows. A study identity holds at most one seat per round.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7**

### Property 8: Plan arithmetic and schedule

For any valid Round_Plan, the plan passes the three checks and the `distinct-tasks-per-seat` check (workflows per arena x tasks per workflow per seat is at most tasks per workflow), and the schedule gives every task of every workflow exactly the planned ballot count and every seat exactly the planned ballots per seat. The sum of planned ballots across seats equals workflows x tasks per workflow x counted ballots per task per workflow. Any plan that fails a check is rejected with an error that names the check. Any plan where workflows per arena x tasks per workflow per seat is greater than tasks per workflow is rejected with a PlanError that names `distinct-tasks-per-seat` and the values involved.

**Validates: Requirements 3.3, 3.4, 3.5, 3.8, 3.10, 3.11, 3.12, 3.13**

### Property 9: Pair view round trip

Serializing a Pair_View and parsing it gives an equivalent Pair_View.

**Validates: Requirement 1.6**

### Property 10: Choice translation round trip

Translating a Choice to an Arm result and back with the same private mapping returns the original Choice. The translation happens only inside the private mapping, after the ballot is recorded.

**Validates: Requirements 5.6, 5.7**

### Property 11: Exclusion independence

Changing every Choice in a seat leaves that seat's exclusion decision unchanged. Exclusion removes whole seats only. A reason not in the frozen list is rejected. An exclusion on a complete round returns an error and changes no seat, no state and no verdict.

**Validates: Requirements 7.3, 7.4, 7.5, 7.6, 7.7, 7.10**

### Property 12: Release and replacement

The Verdict input never contains a ballot from a Released_Seat. A released seat gets exactly one Replacement_Seat with the same planned ballots, held by a Study_Identity that held no seat in the round. The sum of planned ballots across Active_Seats equals the plan total after any release history. No seat is released and no replacement is created once the round is complete or closed.

**Validates: Requirements 12.3, 12.4, 12.5, 12.8, 12.9, 12.11, 12.12, 12.13**

### Property 13: Round deadline

When the round deadline has passed and the round is not complete, `roundStatus` returns `closed`, which the UI shows as "not enough votes yet". The closed round gives no verdict input, now or later, and the state is not recorded as a loss for any workflow. Later ballots, exclusions, releases and replacements do not change a closed round.

**Validates: Requirements 8.3, 8.9, 8.10, 8.11, 8.12, 8.14**

### Property 14: Verdict gate

For a complete round, the first verdict request returns the Verdict input and every later request returns the earlier record without computing a second one. The Verdict input holds exactly the planned total of Counted_Ballots.

**Validates: Requirements 8.4, 8.6, 8.8**

### Property 15: Determinism and purity

The same arguments give identical outputs on repeated calls. No operation reads the clock, the network, a database or ambient randomness. Operations return new values and do not change their inputs.

**Validates: Requirements 2.1, 2.3, 4.11, 9.2, 9.3, 11.1, 11.2, 11.3, 11.4, 11.5**

### Requirements not covered by a property test

Requirements 3.1, 3.2, 3.6 and 3.7 (plan fields, defaults and the two named plans), 4.8, 4.9 and 4.10 (no seat available, seat fill and seat deadline), 5.1, 5.2 and 6.7 (input validation), 6.1 (tagging), 7.1, 7.2, 7.8 and 7.9 (rule freezing, records and decision order), 10.5, 11.6, 11.7 and 11.8 (static checks), 13.5 to 13.10 (the submission boundary, tested as examples at the caller) are covered by example tests and static checks, as listed under Testing strategy.

## Assumptions to confirm

- The engine hashes nothing at run time beyond comparing a supplied commitment to a supplied hash. The hash function is passed in, so the engine imports no crypto module.
- The caller supplies the Study_Identity and the Seat_Deadline for each Replacement_Seat. The engine does not choose people.
- A verdict request record stores the Verdict input. The rating-engine result is stored by the caller and is not part of the engine state.
- Property 2 adds "each output appears exactly once per pair" to the stated requirements. It follows from Requirement 1.1 and is tested there.
- The Seeded_Generator is for fair, repeatable placement only. It is not a secret-keeping primitive. It has 32 bits of state and must never produce a value a voter can see, other than the final left and right placement.
- The caller supplies the IdSource and backs it with a cryptographically secure random source on the server. The engine cannot check that the source is secure. It only checks that ids are unique within a round and that none matches a seed or generator output.
