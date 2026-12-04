# Design Document

## Overview

rating-engine computes one Listed/not-Listed decision per workflow from the Verdict input of a
complete arena-core Round. It lives at `core/packages/engine/src/rating/`, follows the same purity
rules as the rest of the engine (no I/O, no clock, no `Math.random`, seed and hash passed in), and
exposes one public entry point used by both the Server and the browser Verify action:
`recomputeRatingVerdict`. Both callers get byte-identical output for the same input, because both
call the same function through the same module graph.

The model is Bradley-Terry with the plain model fixed at strength 0. Every number that decides the
gate or enters the serialized record is an exact integer or a plain division of two safe integers;
no `Math.log`, `Math.exp`, `Math.pow` or trig function is called on any such path. The interval
around each workflow's win share is a task-clustered bootstrap: resamples draw whole tasks (with
all of that task's records, for every workflow) rather than individual ballots, because tasks, not
ballots, are the unit shared across workflows in one Round.

A Seed_Commitment, checked before any Rating_Record is read, stops a Server from trying seeds
until a borderline workflow clears the gate.

## Architecture

### Module layout

```
core/packages/engine/src/rating/
  types.ts        RatingInput, RatingRecord, RatingResult, AttemptEntry, RatingHashFn,
                   WinShare, BoundaryFlag, RatingWorkflowEntry, RatingVerdict
  constants.ts     DEFAULT_RESAMPLE_COUNT, MAX_RESAMPLE_COUNT, GATE_PERCENTILES_BP,
                   PERCENTILE_METHOD
  validate.ts      validateRatingInput (Requirement 1 + 2 order)
  draw.ts          drawTaskIndex, drawMultiplicities (Requirement 4)
  percentile.ts    percentileIndex, boundFor (Requirement 5)
  compute.ts       computeWith, computeRatingVerdict, scoring, ranking, gate
  serialize.ts     serializeRatingVerdict, parseRatingVerdict
  index.ts         the rating barrel; ../index.ts and ../browser.ts re-export its public
                   names by name (no `export *`)
  moduleGraph.test.ts, propertyGuard.test.ts live in src/rating/ (see Entry points and
                   boundary tests, and Property guard)
```

Rating imports only four modules outside itself: `../errors.js`, `../plan.js`, `../random.js` and
`../types.js` (for `Result`). It imports nothing from `seeds.ts`, `sides.ts`, `tally.ts`,
`translate.ts` or `heldout.ts`. It defines its own `RatingHashFn`, structurally identical to
`heldout.ts`'s `HashFn`, so that rating never imports `heldout.ts` just to name a function shape.
Likewise `RatingResult` is defined in `rating/types.ts` as `'workflow' | 'baseline' | 'tie'`,
structurally equal to arena-core's `ArmResult` but independently named, so `browser.ts` (which does
not export `ArmResult`) never has to name it.

Every `RatingInput` field is read as an own data property, the same discipline `heldout.ts` uses
for `TaskSet`: no getter is invoked, and nothing in the module mutates the input. Every value
returned in a `RatingVerdict` is frozen.

### Data flow

```mermaid
flowchart TD
    A[RatingInput] --> B[validateRatingInput]
    B -- error --> E[Result.error]
    B -- ok --> C[score records per workflow]
    C --> D[build generator from seed via random.ts]
    D --> F[draw Bootstrap_Resamples: draw.ts]
    F --> G[resample numerators per workflow]
    G --> H[percentile.ts: lower/upper bound per workflow]
    C --> I[point win share per workflow]
    H --> J[gate: Listed decision]
    I --> J
    J --> K[RatingVerdict]
    K --> L[serializeRatingVerdict]
    L --> M[Uint8Array]
```

`recomputeRatingVerdict` is `computeRatingVerdict` followed by `serializeRatingVerdict`, exposed as
one function so the Server and the Verify action call exactly the same code path end to end
(Requirement 9.1, 9.2).

### Entry points

`src/index.ts` and `src/browser.ts` each re-export the rating public names by name from
`'./rating/index.js'`. Neither uses `export *`, because `browser.test.ts` forbids it and compares
the exported-name list from source. The browser entry is voter-only with fixed allowlists, so the
rating names are added to those allowlists (see Entry points and boundary tests).
`createGenerator` is reached transitively through `rating/compute.ts` when `browser.ts` is bundled,
which Requirement 9.3 allows, but `browser.ts` itself never names `random.js`, `Seed` or
`SeededGenerator` (Requirement 9.4). The four internal rating functions - `computeWith`,
`drawTaskIndex`, `drawMultiplicities`, `rankFor` - are exported from neither entry point, the same
discipline as the five internal helpers already listed in `browser.ts`'s doc comment.

## Components and Interfaces

### types.ts

```typescript
export type RatingResult = 'workflow' | 'baseline' | 'tie';

export interface RatingRecord {
  readonly taskId: string;
  readonly workflowId: string;
  readonly result: RatingResult;
}

export interface AttemptEntry {
  readonly workflowId: string;
  readonly attemptNumber: number; // 1 or 2, checked in validate.ts
}

/** Same shape as heldout.ts's HashFn, defined here so rating never imports heldout.ts. */
export type RatingHashFn = (text: string) => string;

export type BoundaryFlag = 'none' | 'upper' | 'lower';

export interface WinShare {
  readonly numerator: number;
  readonly denominator: number;
  readonly flag: BoundaryFlag;
}

export interface RatingWorkflowEntry {
  readonly workflowId: string;
  readonly attemptNumber: number;
  readonly lowerPercentileBp: number;
  readonly upperPercentileBp: number;
  readonly point: WinShare;
  readonly lower: WinShare;
  readonly upper: WinShare;
  readonly listed: boolean;
}

export interface RatingVerdict {
  readonly version: 1;
  readonly percentileMethod: 'hyndman-fan-1';
  readonly plan: RoundPlan; // from ../types.js, PLAN_FIELDS order
  readonly resampleCount: number;
  readonly seed: string;
  readonly seedCommitment: string;
  readonly workflows: readonly RatingWorkflowEntry[]; // sorted by workflowId
}

export interface RatingInput {
  readonly plan: PartialRoundPlan; // ../plan.js
  readonly workflowIds: readonly string[];
  readonly taskIds: readonly string[];
  readonly records: readonly RatingRecord[];
  readonly attempts: readonly AttemptEntry[];
  readonly resampleCount?: number;
  readonly seed: string;
  readonly seedCommitment: string;
  readonly hash: RatingHashFn;
}
```

### constants.ts

```typescript
export const DEFAULT_RESAMPLE_COUNT = 1000;
export const MAX_RESAMPLE_COUNT = 100000;
export const GATE_PERCENTILES_BP = {
  1: { lower: 250, upper: 9750 },
  2: { lower: 125, upper: 9875 },
} as const;
export const PERCENTILE_METHOD = 'hyndman-fan-1' as const;
```

`RATING_PROPERTY_COUNT` (10) is not here: it is a test constant that lives in the rating property
guard (`src/rating/propertyGuard.test.ts`), not a public name.

Percentiles are stored as basis points (percentage × 100) so every number in the record stays an
integer: attempt 1 is `{ lower: 250, upper: 9750 }` (2.5 / 97.5), attempt 2 is
`{ lower: 125, upper: 9875 }` (1.25 / 98.75).

### Public surface (exported from `index.ts` and `browser.ts` identically)

```typescript
export function computeRatingVerdict(input: RatingInput): Result<RatingVerdict, EngineError>;
export function serializeRatingVerdict(verdict: RatingVerdict): Uint8Array;
export function parseRatingVerdict(bytes: Uint8Array): Result<RatingVerdict, EngineError>;
export function recomputeRatingVerdict(input: RatingInput): Result<Uint8Array, EngineError>;
export {
  DEFAULT_RESAMPLE_COUNT, MAX_RESAMPLE_COUNT, GATE_PERCENTILES_BP, PERCENTILE_METHOD,
};
export type {
  RatingInput, RatingRecord, RatingResult, AttemptEntry, RatingHashFn,
  WinShare, BoundaryFlag, RatingWorkflowEntry, RatingVerdict,
};
```

`recomputeRatingVerdict` is `computeRatingVerdict` then, on success, `serializeRatingVerdict`; on
failure it returns the same `Result.error`. This is the one function Requirement 9.1/9.2 names as
shared between Server and Verify. The constants are exported from `rating/index.ts` by name, and
`index.ts` and `browser.ts` re-export each name by name.

### Internal surface (exported from neither entry point)

```typescript
// compute.ts - takes a generator factory so tests can inject a scripted or counting generator;
// the public computeRatingVerdict always passes random.ts's createGenerator.
function computeWith(
  input: RatingInput,
  makeGenerator: (seed: string) => Result<SeededGenerator, EngineError>,
): Result<RatingVerdict, EngineError>;

// draw.ts
function drawTaskIndex(gen: SeededGenerator, taskCount: number): number;
function drawMultiplicities(gen: SeededGenerator, taskCount: number, resampleCount: number): Int32Array; // [resample][task] flattened, see Data Models

// compute.ts
function rankFor(numerators: Int32Array /* ascending */, k: number): number; // 0-based index
```

No public name takes or returns a `SeededGenerator`, and no public type is named `Seed` - matching
Requirement 9.4's ban, extended to the names rating-engine introduces.

### errors.ts additions

```typescript
export const ENGINE_ERROR_CODES = [
  'PlanError',
  'ValidationError',
  'SeatError',
  'ConflictError',
  'ExclusionError',
  'VerdictGateError',
  'HeldOutError',
  'RatingInputError',
  'SeedCommitmentError',
] as const;
```

Both new codes carry `details: { field: string; reason: string }` only - never an id, a seed, a
commitment, a hash output, a result or a count (Requirement 1.20, 2.2). Parser errors from
`parseRatingVerdict` reuse the existing `ValidationError` code with the same `{ field, reason }`
shape, because a malformed byte stream is a parsing failure, not a rating-input failure. A
`PlanError` from `validatePlan` is returned unchanged (Requirement 1.5): rating-engine never wraps
or re-codes it.

## Data Models

**RatingRecord** - one comparison: `taskId`, `workflowId`, `result`. No side, no token, no seat id,
no voter identity (Requirement 1.15 rejects any other own field).

**AttemptEntry** - `{ workflowId, attemptNumber }`, one per workflow id, `attemptNumber` is the
integer 1 or 2.

**WinShare** - `{ numerator, denominator, flag }`. `flag` is derived from the integers alone:
`numerator === 0` → `lower`; `numerator === denominator` → `upper`; otherwise → `none`. The engine
never stores a floating-point win share or a numeric Bradley-Terry strength (see Design Decision
below).

**Int32Array layout for resample numerators** - one `Int32Array` per workflow, length
`resampleCount`, holding each resample's point numerator for that workflow before sorting. Values
are bounded by `2 · countedBallotsPerTaskPerWorkflow · tasksPerWorkflow`; at the plan limits
(`countedBallotsPerTaskPerWorkflow` ≤ 1000, `tasksPerWorkflow` ≤ 10000) the maximum is
`2 · 1000 · 10000 = 2×10^7`, well inside `Int32Array`'s range and far inside
`Number.MAX_SAFE_INTEGER`.

**RatingVerdict** - see types.ts above. `workflows` is sorted ascending by `workflowId` using
default `Array.prototype.sort` on strings, i.e. UTF-16 code-unit order - spec-defined, stable, and
the same order `Task_Ids` and `Workflow_Ids` use internally for the draw map (Requirement 4.2).

### Design decision: no numeric strength in the record

Requirement 3.11 offers two options: a pure-JavaScript log, or no numeric strength at all. This
design takes the second option. The record carries the exact win share (integer numerator and
denominator) and the `BoundaryFlag`; the Bradley-Terry strength `log(w / (1-w))` is computed, if at
all, at display time from that exact fraction, and `upper`/`lower` stand in for +/− unbounded
strength. The trade-off: the engine needs no log implementation, pure-JS or native, anywhere on a
gate or serialization path, and no engine code can disagree across JavaScript engines about a log's
last bit - at the cost that a page wanting a human-readable strength number must compute it itself,
out of this spec's scope.

## Algorithms

### Validation order (Requirement 1.21, 2)

Exactly one error is returned, the first in this order:

1. `input` is not a non-null, non-array object → `RatingInputError` field `input` reason
   `not-an-object` (Requirement 1.2)
2. `plan` is not a non-null, non-array object holding all six `RoundPlan` fields as own data
   properties → `RatingInputError` field `plan` reason `not-an-object` or `missing-field`
   (Requirement 1.3). All six fields are read as own-data-property reads (no getter invoked)
   before `validatePlan` is called, so `validatePlan` never fills a missing field with a default.
3. `validatePlan(plan)` → `PlanError`, returned unchanged (Requirement 1.5)
4. `workflowIds` checks (1.6)
5. `taskIds` checks (1.7)
6. `attempts` checks (1.8)
7. `resampleCount` checks (1.10)
8. Work limit: `resampleCount` × number of task ids above 10,000,000 → field `resampleCount` reason
   `work-limit` (1.24)
9. `seed` checks (1.11)
10. `seedCommitment` checks (1.12)
11. `hash` checks (1.13)
12. Seed commitment check: `hash(seed) === seedCommitment` (Requirement 2)
13. `records` is an array → field `record` reason `not-a-list` (1.14)
14. Per-record shape (not-an-object, extra-field), in input order over all records (1.15)
15. Per-record `workflowId` membership, in input order over all records (1.16)
16. Per-record `taskId` membership, in input order over all records (1.17)
17. Per-record `result` enum, in input order over all records (1.18)
18. Count-per-(workflow, task) pair check (1.19)

Records are never read before step 12 passes (Requirement 2.2, 1.22): steps 1-12 only touch `input`,
`plan`, `workflowIds`, `taskIds`, `attempts`, `resampleCount`, `seed`, `seedCommitment` and `hash`.

### Reason codes

| Field | Reason codes |
|---|---|
| `input` | `not-an-object` |
| `plan` | `not-an-object`, `missing-field` |
| `workflowIds` | `not-an-array`, `not-a-non-empty-string`, `duplicate`, `count-mismatch` |
| `taskIds` | `not-an-array`, `not-a-non-empty-string`, `duplicate`, `count-mismatch` |
| `attemptNumber` | `not-an-array`, `unknown-workflow`, `duplicate`, `missing`, `not-1-or-2` |
| `resampleCount` | `not-an-integer`, `out-of-range`, `work-limit` |
| `seed` | `not-a-non-empty-string` |
| `seedCommitment` | `not-a-non-empty-string` |
| `hash` | `not-a-function`, `threw`, `not-a-string` |
| `seed` (commitment check) | `commitment-mismatch` |
| `record` | `not-a-list`, `not-an-object`, `extra-field` |
| `workflowId` | `not-in-workflow-ids` |
| `taskId` | `not-in-task-ids` |
| `result` | `unknown-result` |
| `countPerTaskWorkflow` | `count-mismatch` |

The commitment check uses `RatingInputError` field `hash` for a hash function that throws or
returns a non-string (reasons `threw` / `not-a-string`); a value mismatch between
`hash(seed)` and `seedCommitment` is `SeedCommitmentError` field `seed` reason
`commitment-mismatch`.

### Scoring

Workflow ids and task ids are each sorted once, ascending UTF-16 code-unit order. For workflow `w`
and task `t`, `points[w][t]` is the sum of `Half_Win_Points` (`workflow` → 2, `tie` → 1,
`baseline` → 0) over that pair's records. With `b` the plan's counted ballots per task per workflow
and `T` the number of task ids:

```
point.numerator[w]  = Σ_t points[w][t]
point.denominator    = 2 · b · T
```

`flag` for any `WinShare` is derived from its own numerator/denominator pair as stated in Data
Models above: `numerator === 0` → `lower`, `numerator === denominator` → `upper`, else `none`.

### Draw map (Requirement 4.6)

Bias-free rejection sampling on `nextUint32()` alone - `nextInt` is not used, because its
`Math.floor(float * max)` implementation has a small modulo-style bias from float rounding. For
`T` task ids:

```
M = 0x100000000               // 2^32
limit = M - (M % T)
loop:
  u = gen.nextUint32()
  if u >= limit: continue (reject, draw again)
  index = u % T
```

Every intermediate value is an exact integer below `2^53`. When `T === 1`, `limit === M` so no draw
is ever rejected, but one `nextUint32()` call is still made per slot - the call count still depends
only on `T` and `R`, not on the results (Requirement 4.7).

Resamples are drawn in ascending resample index `r = 0..R-1`, and within each resample in ascending
slot index `s = 0..T-1` (Requirement 4.6). `mult[r][t]` counts how many of resample `r`'s `T` draws
landed on task index `t`. For workflow `w`:

```
numerator[w][r] = Σ_t mult[r][t] · points[w][t]
denominator      = 2 · b · T                      // same for every resample
```

Each workflow's `R` numerators are sorted ascending (`Int32Array.prototype.sort`, which sorts
numerically for a typed array, not lexicographically).

### Percentile (Hyndman and Fan, type 1 - "hyndman-fan-1")

Type 1 is the inverse of the empirical CDF (nearest-rank): for a percentile given in basis points
`bp` (so `bp = percentage × 100`) and `n` resamples,

```
k = ceil(bp · n / 10000)
```

computed in integers as `x = bp · n; k = (x - x % 10000) / 10000 + (x % 10000 === 0 ? 0 : 1)`. Since
`0 < bp < 10000` for every `Gate_Percentile` used here, `k` is always at least 1 and at most `n`.
The bound is the `k`-th smallest numerator - 0-based index `k - 1` in the sorted array. The largest
product used, `9875 · 100000 = 987,500,000`, is under `2^31`, so plain `number` arithmetic never
risks precision loss and the whole computation stays representable the same way in every engine.

Worked example at `n = 1000`:

| percentage | bp | x = bp·n | k = ceil(x/10000) | index (k−1) |
|---|---|---|---|---|
| 2.5 | 250 | 250000 | 25 | 24 |
| 97.5 | 9750 | 9750000 | 975 | 974 |
| 1.25 | 125 | 125000 | 13 | 12 |
| 98.75 | 9875 | 9875000 | 988 | 987 |

The lower bound at 2.5% is the 25th-smallest of 1000 values; the upper bound at 97.5% is the
26th-largest (not the 25th-largest) because type 1 is not mirrored around the median - it is always
"smallest value whose empirical CDF is at least `p`," read from either end in the same direction.
This asymmetry is harmless here because only the lower bound decides the Listed gate (Requirement
5.4); the upper bound is reported but never gates.

Monotonicity of the method: if every resample's numerator for a workflow rises or stays the same
(entrywise, after any realignment the sort induces), every order statistic - hence every
percentile bound - rises or stays the same. This is what Requirement 8.5 relies on for P8.

### Gate (Requirement 5.4)

```
Listed(w) ⟺ 2 · lower(w).numerator > lower(w).denominator
```

Integers only, as stated; never derived from a float win share, a strength or a flag (Requirement
5.5).

## Serialization

### Number_Format

Every number in the record is a non-negative safe integer, written with `String(n)` and matching
`0` or `[1-9][0-9]*` - no sign, no exponent, no decimal point, no leading zero, no `NaN`, no
`Infinity`, no `-0`. Because every stored number - including both percentiles, now in basis points
 -  is an integer, the record has no fractional number anywhere.

### Field order

Top level, in this exact order:

```
version, percentileMethod, plan, resampleCount, seed, seedCommitment, workflows
```

`plan`'s own fields are written in `PLAN_FIELDS` order from `plan.ts`:
`workflowsPerArena, tasksPerWorkflow, countedBallotsPerTaskPerWorkflow, seats, ballotsPerSeat, tasksPerWorkflowPerSeat`.
`workflows` is an array sorted by `workflowId`; each entry, in order:

```
workflowId, attemptNumber, lowerPercentileBp, upperPercentileBp, point, lower, upper, listed
```

Each win share (`point`, `lower`, `upper`), in order: `numerator, denominator, flag`.

`version` (`1`) and `percentileMethod` (`"hyndman-fan-1"`) are named in Requirement 6.1 and let the
parser refuse a record written under a different version or a different percentile method
(Requirement 6.7), instead of silently misreading it. Strings are written with
`JSON.stringify`, which - as of ES2019 - always produces well-formed UTF-16 (lone surrogates are
escaped), so the UTF-8 bytes from `TextEncoder` are always valid. No whitespace, no byte-order
mark.

### Full worked example

Plan: `{ workflowsPerArena: 3, tasksPerWorkflow: 3, countedBallotsPerTaskPerWorkflow: 1, seats: 3, ballotsPerSeat: 3, tasksPerWorkflowPerSeat: 1 }`.
Checked against `validatePlan`: total ballots `3·3·1 = 9 = 3·3`; `ballotsPerSeat = 3 = workflowsPerArena(3) · tasksPerWorkflowPerSeat(1)`; `seats·tasksPerWorkflowPerSeat = 3·1 = 3 = tasksPerWorkflow·countedBallotsPerTaskPerWorkflow = 3·1`; `tasksPerWorkflowPerSeat(1) ≤ 4`. All pass.

Workflow ids `wf-a`, `wf-b`, `wf-c`; task ids `t1`, `t2`, `t3`. `wf-a` wins all three ballots,
`wf-b` ties all three, `wf-c` loses all three. Attempts: `wf-a` 1, `wf-b` 2, `wf-c` 1.
`resampleCount` 5; `seed` `"abc"`; `seedCommitment` is the SHA-256 hex of `"abc"`, which is the
well-known FIPS 180-2 test vector:
`ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`.

Because every workflow scores the same on every task (each workflow's `points[w][t]` is constant
across `t`), every Bootstrap_Resample's numerator for that workflow equals the point numerator no
matter which tasks are drawn or how many times - so the bounds are known without running the
generator at all. Denominator for every workflow: `2 · 1 · 3 = 6`.

- `wf-a`: `6/6`, flag `upper`; lower = upper = `6/6`; Listed (`2·6 = 12 > 6`).
- `wf-b`: `3/6`, flag `none`; lower = upper = `3/6`; not Listed (`2·3 = 6`, not `> 6`).
- `wf-c`: `0/6`, flag `lower`; lower = upper = `0/6`; not Listed (`2·0 = 0`, not `> 6`).

Exact compact bytes, one line (this is literally what `serializeRatingVerdict` writes, byte for
byte - not a description of it):

```json
{"version":1,"percentileMethod":"hyndman-fan-1","plan":{"workflowsPerArena":3,"tasksPerWorkflow":3,"countedBallotsPerTaskPerWorkflow":1,"seats":3,"ballotsPerSeat":3,"tasksPerWorkflowPerSeat":1},"resampleCount":5,"seed":"abc","seedCommitment":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad","workflows":[{"workflowId":"wf-a","attemptNumber":1,"lowerPercentileBp":250,"upperPercentileBp":9750,"point":{"numerator":6,"denominator":6,"flag":"upper"},"lower":{"numerator":6,"denominator":6,"flag":"upper"},"upper":{"numerator":6,"denominator":6,"flag":"upper"},"listed":true},{"workflowId":"wf-b","attemptNumber":2,"lowerPercentileBp":125,"upperPercentileBp":9875,"point":{"numerator":3,"denominator":6,"flag":"none"},"lower":{"numerator":3,"denominator":6,"flag":"none"},"upper":{"numerator":3,"denominator":6,"flag":"none"},"listed":false},{"workflowId":"wf-c","attemptNumber":1,"lowerPercentileBp":250,"upperPercentileBp":9750,"point":{"numerator":0,"denominator":6,"flag":"lower"},"lower":{"numerator":0,"denominator":6,"flag":"lower"},"upper":{"numerator":0,"denominator":6,"flag":"lower"},"listed":false}]}
```

The same record, indented for reading only - this is a view of the bytes above, not a second valid
serialization:

```json
{
  "version": 1,
  "percentileMethod": "hyndman-fan-1",
  "plan": {
    "workflowsPerArena": 3,
    "tasksPerWorkflow": 3,
    "countedBallotsPerTaskPerWorkflow": 1,
    "seats": 3,
    "ballotsPerSeat": 3,
    "tasksPerWorkflowPerSeat": 1
  },
  "resampleCount": 5,
  "seed": "abc",
  "seedCommitment": "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  "workflows": [
    {
      "workflowId": "wf-a",
      "attemptNumber": 1,
      "lowerPercentileBp": 250,
      "upperPercentileBp": 9750,
      "point": { "numerator": 6, "denominator": 6, "flag": "upper" },
      "lower": { "numerator": 6, "denominator": 6, "flag": "upper" },
      "upper": { "numerator": 6, "denominator": 6, "flag": "upper" },
      "listed": true
    },
    {
      "workflowId": "wf-b",
      "attemptNumber": 2,
      "lowerPercentileBp": 125,
      "upperPercentileBp": 9875,
      "point": { "numerator": 3, "denominator": 6, "flag": "none" },
      "lower": { "numerator": 3, "denominator": 6, "flag": "none" },
      "upper": { "numerator": 3, "denominator": 6, "flag": "none" },
      "listed": false
    },
    {
      "workflowId": "wf-c",
      "attemptNumber": 1,
      "lowerPercentileBp": 250,
      "upperPercentileBp": 9750,
      "point": { "numerator": 0, "denominator": 6, "flag": "lower" },
      "lower": { "numerator": 0, "denominator": 6, "flag": "lower" },
      "upper": { "numerator": 0, "denominator": 6, "flag": "lower" },
      "listed": false
    }
  ]
}
```

### Parser

`parseRatingVerdict` first decodes with `new TextDecoder('utf-8', { fatal: true })`; invalid UTF-8
gives `ValidationError` field `bytes` reason `not-utf8`. It then reads the decoded text with a
schema-directed reader that expects each key in the fixed order above and names the field where it
fails, with reasons `missing-field`, `unknown-field`, `wrong-order`, `not-canonical-number`,
`not-canonical-string`, `wrong-type`, `trailing-bytes`. Every string token is additionally checked
against `JSON.stringify(JSON.parse(token)) === token`, so a non-canonical string escape is caught
even though it would parse. The parser checks format only - it never recomputes anything. The
Verify action's actual comparison is "recompute, serialize, compare bytes," done by the caller, not
by the parser.

## Hash function on server and browser

The commitment is lowercase hex SHA-256 of the seed's UTF-8 bytes (64 characters). The engine never
imports a crypto module (the purity rule bans the `crypto` global and the `node:crypto` import in
engine source); the caller supplies `hash: RatingHashFn`.

**Server caller** (outside the engine, e.g. in `services/api`):

```typescript
import { createHash } from 'node:crypto';
const hash: RatingHashFn = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
```

**Browser caller** (in the web layer, not the engine): `crypto.subtle.digest` is asynchronous, but
`RatingHashFn` is synchronous, so the web layer hashes the seed once up front and hands the engine a
lookup function:

```typescript
const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed));
const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
const hash: RatingHashFn = (t) => {
  if (t !== seed) throw new Error('unexpected hash input');
  return hex;
};
```

The engine only ever calls `hash(seed)` (it has no other string to hash), so this lookup is exact;
a call with any other text throws, which `validateRatingInput` turns into the `hash` /
`threw` error. `crypto.subtle` requires a secure context, which holds here because the apps are
served over HTTPS by CloudFront.

**Alternative not chosen**: a synchronous pure-JavaScript SHA-256 package, which would let the
browser caller build a plain `RatingHashFn` with no async step and no lookup indirection, at the
cost of one more dependency. Not chosen: the browser lookup wrapper above is accepted and no new
dependency is added. The engine itself stays hash-agnostic either way - it only ever calls the
function it is given.

## Entry points and boundary tests

`browser.ts` is voter-only with fixed allowlists in `browser.test.ts`. The rating names are added
to those allowlists, and the old test (`the browser entry exports every server function except the
server-only ones`) no longer exists, so nothing here depends on it. Changes to `browser.test.ts`:

- Add the rating values to `BROWSER_VALUES`: `computeRatingVerdict`, `serializeRatingVerdict`,
  `parseRatingVerdict`, `recomputeRatingVerdict`, `DEFAULT_RESAMPLE_COUNT`, `MAX_RESAMPLE_COUNT`,
  `GATE_PERCENTILES_BP`, `PERCENTILE_METHOD`.
- Add the rating types to `BROWSER_TYPES`: the public types from `rating/types.ts`
  (`RatingInput`, `RatingRecord`, `RatingResult`, `AttemptEntry`, `RatingHashFn`, `WinShare`,
  `BoundaryFlag`, `RatingWorkflowEntry`, `RatingVerdict`).
- Add one rating test: each rating value is exported from both entries (`index.ts` and
  `browser.ts`) with the same identity (`server.recomputeRatingVerdict === browser.recomputeRatingVerdict`,
  and so on), and the internals `computeWith`, `drawTaskIndex`, `drawMultiplicities`, `rankFor` are
  exported from neither.
- No rating name may appear in `SERVER_ONLY_TYPES` or `SERVER_ONLY_FUNCTIONS` (`Seed`,
  `SeededGenerator`, `ArmResult` and so on); the existing source-name test enforces this. The
  existing check that `browser.ts`'s source never names `'./random.js'` still passes, because
  `browser.ts` only imports `'./rating/index.js'` for rating.

### Module graph test (new)

Add `src/rating/moduleGraph.test.ts`. It replaces a hand-written import walker with esbuild's
metafile, the approach `browserBundle.test.ts` already uses. The test bundles the file that
`package.json` exports as `./browser` with the same esbuild options as `browserBundle.test.ts`
(`bundle`, `platform: 'browser'`, `format: 'esm'`, `write: false`, `metafile: true`,
`logLevel: 'silent'`; esbuild 0.28.2 is already a devDependency). It normalises the
`metafile.inputs` keys to forward slashes relative to the package, and asserts:

- The rating modules are present.
- `src/random.ts` is present, and the only input whose `imports` list it is `src/rating/compute.ts`.
- None of `src/seeds.ts`, `src/sides.ts`, `src/tally.ts`, `src/translate.ts`, `src/heldout.ts`,
  `src/restore.ts`, `src/seats.ts`, `src/ballots.ts` is present.

esbuild drops type-only imports, so the metafile shows runtime reachability only, which is what
Requirement 9.6 asks. `browserBundle.test.ts` is unchanged and still checks that the bundle has no
`node:` import. Today `browser.ts` reaches no runtime import of `random.ts`; after this change it
does, through `rating/compute.ts`, which Requirement 9.3 allows.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system - essentially, a formal statement about what the system should do. Properties serve as the
bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Ordered validation and side-effect-free failure

For all Rating_Inputs, and for all ways of breaking the input at exactly one position in the
Requirement 1.21 check order (input not-an-object, plan not-an-object or missing-field,
`validatePlan`, then criteria 1.6, 1.7, 1.8, 1.10, 1.24, 1.11, 1.12, 1.13, then Requirement 2, then
1.14, 1.15, 1.16, 1.17, 1.18, 1.19, records checked in input order within 1.15-1.18): the
Rating_Engine returns exactly the
error of that one check (no later check's error, even if the input also violates a later check),
the generator-factory argument of `computeWith` is never called, and the returned error's details
hold only `field` and `reason` - no id, seed, commitment, hash output, result or count. The
breaking cases include a non-object input (including `null` and an array), a plan that is not an
object, a plan with any one of the six fields missing (which `validatePlan` alone would default),
and a `records` value that is not a list. For all
Rating_Inputs that satisfy every check, the Rating_Engine returns `ok: true` with a number of
Rating_Records equal to `workflowsPerArena × tasksPerWorkflow × countedBallotsPerTaskPerWorkflow`.

**Validates: Requirements 1.2, 1.3, 1.5, 1.6, 1.7, 1.8, 1.10, 1.11, 1.12, 1.13, 1.14, 1.15, 1.16, 1.17, 1.18, 1.19, 1.20, 1.21, 1.22, 1.23, 1.24**

### Property 2: Seed commitment checked before any record is read

For all Rating_Inputs that pass Requirement 1 through criterion 13, and for all seeds whose hash
does not equal the supplied `seedCommitment`: the Rating_Engine returns a `SeedCommitmentError`
with field `seed` and reason `commitment-mismatch`, and makes zero property accesses on any
Rating_Record (checked by wrapping `records` in a `Proxy` that counts every trap invocation before
calling `computeWith`, and asserting the count is zero). For all seeds whose hash does equal the
commitment, this check passes and computation proceeds. The same function performs this check
whichever entry point (`index.ts` or `browser.ts`) is used.

**Validates: Requirements 2.1, 2.2, 2.3**

### Property 3: Exact win share and boundary flag

For all valid Rating_Inputs and any one workflow: that workflow's point `WinShare.numerator`
equals a direct recount of `Half_Win_Points` (2 per `workflow` result, 1 per `tie`, 0 per
`baseline`) summed over exactly that workflow's records, and `WinShare.denominator` equals
`2 × (that workflow's record count)`. The resulting fraction `numerator / denominator` lies in
`[0, 1]`. The flag is `upper` if and only if every one of that workflow's records is `workflow`
(numerator equals denominator), `lower` if and only if every record is `baseline` (numerator is
zero), and `none` otherwise - including a workflow with every decisive record `workflow` and at
least one `tie`.

**Validates: Requirements 3.2, 3.3, 3.4, 3.7, 3.8, 3.9, 3.12**

### Property 4: Resample draws depend only on seed, task count and resample count

For all seeds, task counts `T` and resample counts `R`: the sequence of values drawn by the draw
map, and the total number of `nextUint32()` calls, are identical for any two Rating_Inputs sharing
the same seed, `T` and `R` but differing in record results or record order - proven by wrapping the
generator in a call-counting, call-logging wrapper and comparing both the log and the count across
the two inputs. Within one such draw sequence, a task drawn `k` times in one resample contributes
all of that task's records, for every workflow, exactly `k` times to that resample. Calling
`computeRatingVerdict` twice on the identical input, in the same process, returns identical
Bootstrap_Resamples and identical interval bounds both times.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.6, 4.7, 4.10**

### Property 5: Bounds and gate match an independent reference model

For all valid Rating_Inputs: building each Bootstrap_Resample explicitly as a literal list of
records (copying each task's records `k` times for its drawn multiplicity `k`), computing each
workflow's win share in each resample as a plain float, sorting those floats, and picking the
Hyndman-Fan type-1 percentile by its own definition - the smallest value `v` such that
`count(values ≤ v) × 10000 ≥ bp × n` (an integer comparison on the count, not a float
threshold) - and mapping that chosen resample back to its integer numerator and denominator, gives
bounds identical to the ones `computeRatingVerdict` reports, for both the lower bound (at the
Requirement 5.2/5.3 percentile for the workflow's `attemptNumber`) and the upper bound. For every
workflow, `lower.numerator / lower.denominator ≤ upper.numerator / upper.denominator`. A workflow
is reported `listed` if and only if `2 × lower.numerator > lower.denominator`.

**Validates: Requirements 4.8, 4.9, 4.11, 5.2, 5.3, 5.4, 5.5**

### Property 6: Serialization round-trips and the parser refuses every malformed variant it names

For all valid Rating_Inputs: `parseRatingVerdict(serializeRatingVerdict(computeRatingVerdict(input).value))`
returns the original verdict, and serializing that parsed value again gives byte-identical output
to the first serialization. For all such serialized bytes, and for each of the following single
mutations - removing one field, adding one unknown field, swapping the order of two adjacent keys,
rewriting one integer as `1.0`, `1e3`, `-0`, or with a leading zero, replacing `version` with any
integer other than 1, replacing `percentileMethod` with any other string, and corrupting one byte
to break UTF-8 validity - `parseRatingVerdict` returns an error naming the affected field (or
`bytes` for the UTF-8 case) and a reason code, never a parsed `RatingVerdict`.

**Validates: Requirements 6.1, 6.2, 6.5, 6.6, 6.7, 6.8**

### Property 7: Order invariance

For all valid Rating_Inputs, and for all permutations applied independently to the Rating_Records,
the Workflow_Ids, the Task_Ids, or the entries of the Attempt_Numbers (each permutation keeping the
input otherwise valid - ids are permuted as a list, not relabeled): `recomputeRatingVerdict`
returns byte-identical serialized output to the unpermuted input, with every field compared, none
excluded.

**Validates: Requirements 8.1**

### Property 8: Monotonicity

For all valid Rating_Inputs, any one workflow `w`, and any one of `w`'s records whose result is
`baseline` or `tie`: changing that one record's result to `workflow`, with everything else in the
input unchanged, does not decrease `w`'s point, lower-bound or upper-bound `WinShare` (compared as
`numerator / denominator` over the unchanged denominator, consistent with the Requirement 3.10
strength order). Every other workflow's entry in the resulting verdict is byte-identical to its
entry before the change. If `w` was `listed` before the change, `w` is `listed` after.

**Validates: Requirements 8.3, 8.4, 8.5, 8.6, 8.7**

### Property 9: Same function, same bytes across entry points

For all valid Rating_Inputs: `browser.recomputeRatingVerdict` and `index.recomputeRatingVerdict`
are reference-identical (`===`), and calling either on the same input returns byte-identical
serialized output.

**Validates: Requirements 9.1, 9.2, 9.7**

### Property 10: Workflow independence

For all valid Rating_Inputs, any one workflow `w`, and any change to the Rating_Records of any
other workflow (any result value, for any of that other workflow's records): `w`'s entry in the
resulting `RatingVerdict` - point, lower, upper, flags, and `listed` - is byte-identical to `w`'s
entry before the change.

**Validates: Requirements 5.6**

### Valid-input arbitrary (shared by all properties above)

To generate a Rating_Input that always passes `validatePlan` and Requirement 1's checks:
`W` (workflow count) in `1..6`; `tasksPerWorkflowPerSeat` in `1..4`; `k` (a free integer multiplier)
in `1..3`; `T = W · tasksPerWorkflowPerSeat · k` (task count); `b`
(`countedBallotsPerTaskPerWorkflow`) in `1..4`; `ballotsPerSeat = W · tasksPerWorkflowPerSeat`;
`seats = W · k · b`. This always satisfies `validatePlan`'s three equations:
`seats · ballotsPerSeat = W·T·b` (total ballots both ways),
`seats · tasksPerWorkflowPerSeat = T · b` (per-workflow ballots both ways), and
`W · tasksPerWorkflowPerSeat ≤ T` (distinct tasks per seat). Workflow and task ids are generated as
distinct strings, including some containing non-ASCII and astral-plane characters, to exercise
UTF-16 code-unit sort order. `resampleCount` (`R`) ranges `1..200` to keep property runs fast; a
toy synthetic hash function (not real SHA-256) stands in for `RatingHashFn` in every property except
the hash-function design tests, which are covered by unit tests against the real `node:crypto` and
`crypto.subtle` paths (Hash function section above).

## Error Handling

| Code | When | Details |
|---|---|---|
| `PlanError` | `validatePlan` rejects the plan | passed through unchanged from `plan.ts` |
| `RatingInputError` | Requirement 1 field check fails (see reason-code table above) | `{ field, reason }` |
| `SeedCommitmentError` | `hash(seed) !== seedCommitment` | `{ field: 'seed', reason: 'commitment-mismatch' }` |
| `ValidationError` | `parseRatingVerdict` rejects malformed bytes | `{ field, reason }` (field is `bytes` for UTF-8 failures) |

No error of any of these codes ever includes an id, a seed, a commitment, a hash output, a result
value or a count (Requirement 1.20). `RatingInputError` and `SeedCommitmentError` are added to
`ENGINE_ERROR_CODES` in `errors.ts`; no other engine code is touched.

## Testing Strategy

**Dual approach.** Property tests (above) cover universal behavior across the input space; unit
tests cover specific, hand-checked examples, boundary conditions, and every reason code, so a
regression in one named code path is caught even if a generator rarely produces it.

**Property test configuration.** Each of the 10 properties is implemented as a single fast-check
property test, `numRuns` at least 100, tagged `Feature: rating-engine, Property N` matching the
property's number above. fast-check is already a dependency of this package (used by arena-core's
own property tests); rating-engine reuses it rather than adding a new PBT library.

**Known-answer unit tests:**

- Every ballot won: all records `workflow` for one workflow → `listed: true`, every flag `upper`,
  for any seed (the bounds cannot move once every resample numerator equals the denominator).
- Every ballot lost: all records `baseline` → `listed: false`, every flag `lower`.
- All ties: a workflow with every record `tie` → point win share one-half (e.g. `3/6`), flag
  `none`, `listed: false`.
- The serialized example of the Serialization section above, checked byte for byte.
- One fully hand-worked `computeWith` call with a scripted generator, exercising the draw map's
  rejection branch:

  Plan `{ workflowsPerArena: 1, tasksPerWorkflow: 3, countedBallotsPerTaskPerWorkflow: 1, seats: 3, ballotsPerSeat: 1, tasksPerWorkflowPerSeat: 1 }`
  (`W=1, T=3, b=1`; `validatePlan`: `3·1·1=3=3·1`; `ballotsPerSeat 1 = 1·1`; `seats·1=3=3·1`; `1≤4` - all pass).
  Records: `t1` → `workflow` (2 points), `t2` → `tie` (1 point), `t3` → `baseline` (0 points).
  Attempt 1. `R = 4`.

  `T = 3`: `2^32 mod 3 = 1`, so `limit = 4294967295` and the raw value `0xFFFFFFFF` is rejected
  when drawn. Scripted `nextUint32()` outputs, in call order:
  `0, 0, 0 | 0xFFFFFFFF, 1, 2, 2 | 3, 4, 5 | 2, 2, 1` (13 calls total; the `0xFFFFFFFF` is a
  rejection, consuming a call but no slot).

  - Resample 0: draws map to indices `t1, t1, t1` → numerator `2+2+2 = 6`.
  - Resample 1: first draw rejected, then `t2, t3, t3` → numerator `1+0+0 = 1`.
  - Resample 2: `t1, t2, t3` → numerator `2+1+0 = 3`.
  - Resample 3: `t3, t3, t2` → numerator `0+0+1 = 1`.

  13 generator calls total. Sorted numerators: `[1, 1, 3, 6]`. `n = 4`:
  lower (attempt 1, bp 250): `k = ceil(250·4/10000) = 1` → index 0 → `1/6`, flag `none`.
  upper (bp 9750): `k = ceil(9750·4/10000) = 4` → index 3 → `6/6`, flag `upper`.
  Point: `3/6`, flag `none`. Gate: `2·1 = 2`, not `> 6` → not listed.

- One unit test per reason code in the table above, each built to fail exactly that check and no
  earlier one.
- Unit tests for the `purity/exact-math` rule fixtures (see below): one fixture per banned member
  and operator, one fixture using only allowed members, run through the existing
  `tools/purity/purity.test.ts` harness.

**Cross-runtime golden.** Add rating fixtures to `crossRuntime.fixtures.ts` - synthetic inputs
using the file's existing toy hash function in place of `RatingHashFn` for the commitment - and
regenerate `crossRuntime.golden.json` with `pnpm --filter @poppy/engine golden:update`. The existing
`crossRuntime.node.test.ts` and `crossRuntime.dom.test.ts` then compare the new fixtures' bytes
against the golden file, same as every other engine fixture. One honesty note belongs in the test
file's comments and in this design: `happy-dom` (used by `crossRuntime.dom.test.ts`) runs on
Node's own V8, so that comparison is V8 against V8, not cross-engine evidence, and the test source
says so (Requirement 9.9). The cross-engine guarantee is the exact-math rule: every serialized
value is an integer and the gate uses integers only, enforced by the `purity/exact-math` lint rule
(integer arithmetic and plain division give the same result in every engine by the ECMAScript
specification). This package has no Playwright test. Recomputing a published verdict in Chromium,
WebKit and Firefox belongs to the front-end end-to-end tests later, outside this spec.

**Purity rule extension.** A new rule, `purity/exact-math`, applied in `eslint.config.js` to
`src/rating/**/*.ts` except test files. It reports: `Math.log`, `Math.log1p`, `Math.log2`,
`Math.log10`, `Math.exp`, `Math.expm1`, `Math.pow`, `Math.cbrt`, `Math.hypot`, `Math.sin`,
`Math.cos`, `Math.tan`, `Math.asin`, `Math.acos`, `Math.atan`, `Math.atan2`, `Math.sinh`,
`Math.cosh`, `Math.tanh`, `Math.asinh`, `Math.acosh`, `Math.atanh`; the `**` operator and `**=`;
and destructuring any of those `Math` members. Allowed members (never reported): `floor`, `ceil`,
`trunc`, `min`, `max`, `abs`, `sign`, `imul` (and `sqrt`, though nothing in this design needs it).
Fixtures and the rule's own unit tests live in `tools/purity/`, following the existing
`fixtures.ts` / `purity.test.ts` / `rule.ts` layout for `purity/no-impure`.

**Property guard.** The existing `propertyGuard.test.ts` reads `src/` non-recursively and only
counts `"Feature: arena-core, Property N"` tags, so it never looks inside `src/rating/`. Add
`src/rating/propertyGuard.test.ts`, a second, independent guard. It applies the same checks as the
current arena-core guard, which now also rejects skips, `numRuns` expressions, next-line and
bracket-access gaps:

- tag count: each `N` from 1 to `RATING_PROPERTY_COUNT` (a test constant defined in this guard
  file, value 10) is tagged `"Feature: rating-engine, Property N"` in exactly one file, and no `N`
  above the count appears;
- every `fc.assert` in those files resolves a `numRuns` of at least 100, using the same
  named-constant resolution as the arena-core guard, and refuses a `numRuns` expression;
- no skip, only or todo variant (`.skip`, `.only`, `.todo`, `.skipIf`, `.runIf`, `.fails` on
  `it`/`test`/`describe`, `xit`/`fit`/`xdescribe`), including the next-line and bracket-access
  forms, with comments stripped first so a commented-out skip does not trip it;
- it scans `src/` recursively, and every rating-tagged file must be under `src/rating/`.

**Proposal (the founder can decline).** To keep the two guards from drifting, extract the scanning
helpers into `tools/property-guard/scan.ts`. That folder is outside `src/`, so the purity lint does
not apply to its `node:fs` use. The arena-core guard would be switched to it in a separate,
test-only change that keeps its behavior. If the founder declines, the rating guard copies the
checks instead, and the two copies are kept in step by hand. Until the founder decides, the
arena-core guard is not modified.

**Module graph and boundary tests** are described in Entry points and boundary tests above and run
as ordinary Vitest unit tests, not property tests, because they check a fixed static fact about the
module graph, not a behavior that varies with input.

## Performance measurement

Requirement 10 keeps all clock reads out of the engine. The harness lives in
`core/packages/engine/tools/rating-bench/`:

- `measure.ts` - exported function taking a `clock: () => number` and a `date: string` (ISO date,
  passed in, never read from the system clock) as arguments. It builds synthetic, explicitly
  labelled-synthetic Rating_Inputs for the two plans below, checks each plan with `validatePlan`
  first (stopping with an error naming the plan and the failed check if a plan is refused, and
  recording no time for it), calls `recomputeRatingVerdict` twice per plan, asserts the two byte
  outputs are identical, and returns one measurement entry per plan.
- Default plan: `{ workflowsPerArena: 3, tasksPerWorkflow: 20, countedBallotsPerTaskPerWorkflow: 8, seats: 40, ballotsPerSeat: 12, tasksPerWorkflowPerSeat: 4 }`, `resampleCount: 1000`.
- Six-workflow plan: `{ workflowsPerArena: 6, tasksPerWorkflow: 20, countedBallotsPerTaskPerWorkflow: 8, seats: 80, ballotsPerSeat: 12, tasksPerWorkflowPerSeat: 2 }`, `resampleCount: 1000`.
- `node.ts` - the only runner. It passes `performance.now` and a `--date` CLI argument to
  `measure.ts`, records the engine as Node.js with `process.versions.v8`, and writes the result
  (Requirement 10.9: Node.js only; no other runtime rows are part of this spec).
- Output: `docs/rating-engine/verify-timing.md`. **Every row in that file is PLANNED until the
  harness is actually run** - this design adds no measured number. While a plan has no recorded
  run, its row reads "PLANNED" and states no time.
- The doc labels "under 2 seconds on a laptop" as a target only; no test in this repository asserts
  a wall-clock bound.

**Work estimate, in operations, not time** (no timing claim, since nothing has run). The task
count for the draw map is `T = tasksPerWorkflow = 20` (draws are over task slots, not per
workflow), so for the default plan, `R · T` draws = `1000 · 20 = 20,000`, and `R · W · T`
multiply-adds (one per workflow per resample per task slot in the numerator sum) =
`1000 · 3 · 20 = 60,000`. For the six-workflow plan, multiply-adds = `1000 · 6 · 20 = 120,000`.
The plan's size limits allow `resampleCount` up to
100,000 and `workflowsPerArena · tasksPerWorkflow` up to roughly 1,000,000 by the engine's existing
plan caps. `drawMultiplicities` holds one Int32 per draw, so `resampleCount` × `tasksPerWorkflow`
could reach 1,000,000,000 entries. Requirement 1.24 therefore caps `resampleCount` × the number of
task ids at `MAX_RESAMPLE_DRAWS` = 10,000,000, refused as `resampleCount` / `work-limit` right
after the range check. Both measured plans are far below it (20,000 draws).

## Decisions from design review

These are the outcomes of the design review. `requirements.md` already holds the accepted changes.

**(a) Missing-plan-field guessing.** Accepted as Requirement 1.3. `validatePlan` fills any missing
`RoundPlan` field with `DEFAULT_ROUND_PLAN`'s value, so the rating validator checks that `plan` is
a non-null, non-array object holding all six fields as own data properties before it calls
`validatePlan`. Failure gives `RatingInputError` field `plan`, reason `not-an-object` or
`missing-field`.

**(b) Non-object input and non-array `records`.** Accepted as Requirement 1.2 (field `input`,
reason `not-an-object`, the very first check) and Requirement 1.14 (field `record`, reason
`not-a-list`), as designed in the Validation order and the reason-code table above.

**(c) Cross-engine evidence.** No Playwright in the engine package. Every serialized value is an
integer and the gate uses integers only, so the exact-math rule is the cross-engine guarantee.
`happy-dom` runs on Node's V8 and the test source says so (Requirement 9.9). Recomputing a
published verdict in Chromium, WebKit and Firefox belongs to the front-end end-to-end tests later.

**(d) `version` and `percentileMethod`.** Accepted as part of Requirement 6.1, and the parser
refuses any other value (Requirement 6.7).

**(e) Hash in the browser.** The browser lookup wrapper is accepted and no new dependency is added.
The pure-JavaScript SHA-256 alternative is not chosen.
