# Implementation Plan

## Overview

Every task is required and is one commit. Every task ends with its own tests passing before the commit, and every property-test task uses fast-check with `numRuns` of at least 100 and the tag `Feature: arena-core, Property <N>`. All code lives in `core/packages/engine` unless a task says otherwise. The engine does no I/O.

## Tasks

- [x] 1. Set up the workspace and the engine package
  - Add the pnpm workspace file, the root `package.json` and `turbo.json` with `typecheck` and `test` tasks.
  - Create `core/packages/engine` with `package.json` (Node 24 engines field), a strict TypeScript config, Vitest and fast-check.
  - Add one smoke test that passes, so `pnpm test` and `pnpm typecheck` run clean from the repo root with no pipe on the exit path.
  - _Requirements: 11.1, 11.2, 11.3_

- [x] 2. Add the shared types, the Result type and the error codes
  - Define `Result`, `Choice`, `EvidenceClass`, `RoundPlan`, `PairView`, `PrivateMapping`, `VoterBallotSubmission` and `Ballot` as in design.md.
  - Define `EngineError` with the codes `PlanError`, `ValidationError`, `SeatError`, `ConflictError`, `ExclusionError`, `VerdictGateError` and `HeldOutError`.
  - Keep `PairView` and `PrivateMapping` as separate types.
  - _Requirements: 1.5, 5.1, 6.1_

- [x] 3. Add the Seeded_Generator and the missing-seed error
  - Build a deterministic generator from a seed with no `Math.random`.
  - Return a validation error when no generator or seed is supplied.
  - Example tests: same seed gives the same sequence, different seeds differ, a missing seed returns the error.
  - _Requirements: 2.1, 2.6, 2.7, 11.4_

- [x] 4. Add the seed kinds and practice-seed separation
  - Add distinct branded types `CountedRoundSeed` and `PracticeSeed` so one cannot be passed where the other is expected.
  - Make the practice-pair path accept only a `PracticeSeed`, and reject a practice seed equal to any counted-round seed supplied for comparison.
  - Example tests for both rejections. The "cannot be derived" part is a caller duty; record it as a comment on the type.
  - _Requirements: 13.3, 13.4_

- [x] 5. Add the purity guard
  - Add an ESLint rule and a test that fail on imports of network, file system, database, clock or crypto modules, and on `Date.now`, `new Date()` and `Math.random` in engine source.
  - Add a failing fixture that proves the rule fires.
  - _Requirements: 11.1, 11.2, 11.3, 11.4_

- [x] 6. Add the static text scan
  - Add a test that scans engine source, fixtures, tests and comments for a word that names an app, for sealed task text, and for an uppercase or mixed-case spelling of the product name.
  - Keep the app-name word list outside `core/` so the engine tree stays clean.
  - Add a failing fixture for each check.
  - _Requirements: 10.5, 11.6, 11.7, 11.8_

- [x] 7. Validate the Round_Plan
  - Implement `validatePlan` with the defaults, the three arithmetic checks, positive-integer checks and the cap of 4 tasks per workflow per seat.
  - Errors name the failing check and the values involved.
  - Example tests: the default plan (40 seats, 480 ballots), the 25-seat plan (300 ballots), each failing check, a non-integer field, and a cap breach.
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10_

- [x] 8. Build the seat schedule
  - Implement `buildSchedule(plan, generator)` so every task of every workflow gets exactly the planned ballot count, every seat gets exactly the planned ballots, and no seat repeats a task.
  - In a default-plan seat, the 12 task identities are pairwise different, with 4 for each of the 3 workflows.
  - Example tests on the default and 25-seat plans.
  - _Requirements: 3.11, 3.12, 4.3, 4.4, 4.5_

- [x] 9. Write the property test for Property 8: plan arithmetic and schedule
  - For any valid plan, the checks pass, the schedule meets the planned counts, and the sum of planned ballots equals the plan total.
  - For any plan that fails a check, the error names that check.
  - _Requirements: 3.3, 3.4, 3.5, 3.8, 3.10, 3.11, 3.12, 3.13_
  - **Property 8: Plan arithmetic and schedule**
  - **Validates: Requirements 3.3, 3.4, 3.5, 3.8, 3.10, 3.11, 3.12, 3.13**

- [x] 10. Assign sides
  - Implement `assignSides` using only the generator, balanced across left and right within a seat and within each workflow.
  - Each output appears exactly once per pair.
  - _Requirements: 2.2, 2.3, 2.4, 2.5, 2.6, 1.1_

- [x] 11. Write the property test for Property 2: side assignment
  - For any seed, each output appears exactly once per pair.
  - The same seed and inputs give the same sides.
  - The workflow Arm is on the left in half of a seat's pairs (difference at most 1), and the same holds within each workflow.
  - _Requirements: 1.1, 2.2, 2.3, 2.4, 2.5, 2.6_
  - **Property 2: Side assignment**
  - **Validates: Requirements 1.1, 2.2, 2.3, 2.4, 2.5, 2.6**

- [x] 12. Build the Pair_View and the private mapping
  - Implement `buildPairView(outputs, idSource)` returning `{ view, mapping }`. It draws `pairId`, `leftOutputId` and `rightOutputId` from the caller's `IdSource`, never from the Seeded_Generator, and the view has no field naming the Arm, creator, workflow id, workflow version, model, baseline or Side_Label.
  - The function takes no seed and no generator.
  - Check that ids are unique within a round, and reject an id that repeats.
  - Add `serializePairView` and `parsePairView`.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 13.1_

- [x] 13. Write the property test for Property 1: blinding
  - For any round and any seed, no voter-facing view contains an arm, creator, workflow, model, baseline or side label, in any field or value.
  - Inputs that differ only in those fields give views identical except for outputs and opaque ids.
  - The seed is absent from the serialized view and from every browser-bound value for a counted round, in decimal, hex and base64 forms. A practice pair uses a practice seed that differs from every counted-round seed.
  - The ids are independent of the generator: the same seed with different id sources gives the same placement and different ids, and the same id source output with different seeds gives the same ids. Every id in a view is a value the test's id source returned, and none equals or encodes any generator output.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.7, 13.1, 13.2, 13.3, 13.4_
  - **Property 1: Blinding**
  - **Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.7, 13.1, 13.2, 13.3, 13.4**

- [x] 14. Write the property test for Property 9: pair view round trip
  - For any Pair_View, serializing then parsing gives an equivalent Pair_View.
  - _Requirements: 1.6_
  - **Property 9: Pair view round trip**
  - **Validates: Requirements 1.6**

- [x] 15. Record ballots
  - Implement `recordBallot(state, ballot, now)` taking the server-side `Ballot`, never a `VoterBallotSubmission`.
  - Reject an unknown Choice, and a missing or unknown Evidence_Class, with a validation error.
  - A repeated Ballot_Token with the same Choice stores one ballot. A repeated token with a different Choice keeps the first ballot and returns a conflict error.
  - Example tests for each rule.
  - _Requirements: 5.1, 5.2, 5.3, 5.5, 6.1, 6.7_

- [x] 16. Translate a Choice to an Arm result
  - Implement the translation inside the private mapping only, run after the ballot is recorded.
  - _Requirements: 5.6_

- [x] 17. Write the property test for Property 10: Choice translation round trip
  - Translating a Choice to an Arm result and back with the same private mapping returns the original Choice.
  - _Requirements: 5.6, 5.7_
  - **Property 10: Choice translation round trip**
  - **Validates: Requirements 5.6, 5.7**

- [x] 18. Request a seat
  - Implement `requestSeat(state, studyIdentity, now, seatDeadline)`: the seat deadline is required and stored on the seat, a second request by the same identity returns the existing seat, at most one seat per identity per round, and an error when no seat is available.
  - Example tests for each case.
  - _Requirements: 4.1, 4.2, 4.8_

- [x] 19. Enforce the seat ballot rules
  - Reject a ballot that would be a fifth counted ballot by one seat on one workflow.
  - Reject a ballot that repeats a task already shown in the same seat.
  - _Requirements: 4.3, 4.5, 4.6, 4.7_

- [x] 20. Write the property test for Property 7: seat rules
  - No seat repeats a task, and nobody exceeds 4 counted ballots on one workflow.
  - In a default-plan seat the 12 task identities are pairwise different, 4 per workflow. One identity holds at most one seat per round.
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7_
  - **Property 7: Seat rules**
  - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7**

- [x] 21. Add the frozen Exclusion_Rules and the exclusion decision
  - Accept the rule list before the round starts and freeze it when the round starts.
  - Reject a reason that is not in the frozen list.
  - Evaluate each rule on inputs that hold no Choice and no Arm result. Exclude whole seats only, and record the seat id and the rule that applied.
  - Example tests for freezing, rejection and the record.
  - _Requirements: 7.1, 7.2, 7.3, 7.5, 7.7, 7.8_

- [x] 22. Mark seats at Seat_Close
  - A seat reaches Seat_Close when all its ballots are cast or its Seat_Deadline passes. Decide its exclusion first, then mark it Filled_Seat only if it is not excluded and was filled before the deadline.
  - An excluded seat leaves all its ballots out of the Verdict input. Time comes in as an argument.
  - Example tests for the order of decision, a late seat and an excluded seat.
  - _Requirements: 4.9, 4.10, 4.11, 7.4, 7.9_

- [x] 23. Release seats and create replacements
  - Add the `advance(state, now)` sweep that releases a seat whose Seat_Deadline passed before all its ballots were cast. Release an excluded seat too.
  - Give a released seat's ballot schedule to exactly one Replacement_Seat with the same planned ballots. The caller supplies the new Study_Identity and Seat_Deadline.
  - Reject a Study_Identity that holds or held any seat in the round. Reject a ballot for a released seat. A released seat is never a Filled_Seat.
  - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 12.10_

- [x] 24. Filter the Verdict input by evidence class
  - Build the Verdict input from Counted_Ballots in Filled_Seats only, leaving out judge and guest ballots and all ballots of released or excluded seats.
  - No judge or guest ballot changes a listing.
  - Example tests for each exclusion path.
  - _Requirements: 6.2, 6.3, 6.4, 12.9_

- [x] 25. Compute tallies from the full history
  - Implement `tally(history, state)` with no running total, per workflow and per task, with the plain-model and workflow results separated.
  - _Requirements: 9.1, 9.2, 9.7_

- [x] 26. Write the property test for Property 3: ballots and tally
  - Recording any ballot twice gives the same state as recording it once.
  - The counted tally equals a recount from the full history, in any order, with or without duplicates.
  - Per workflow, left, right and tie counts sum to the Counted_Ballots from Filled_Seats.
  - _Requirements: 5.3, 5.4, 9.1, 9.3, 9.4, 9.5, 9.6_
  - **Property 3: Ballots and tally**
  - **Validates: Requirements 5.3, 5.4, 9.1, 9.3, 9.4, 9.5, 9.6**

- [x] 27. Write the property test for Property 5: practice isolation
  - Adding or removing any number of judge or guest ballots leaves the counted tally, the Verdict input and every listing unchanged.
  - Adding Counted_Ballots from a seat that is not a Filled_Seat leaves the Verdict input unchanged.
  - _Requirements: 6.2, 6.3, 6.4, 6.5, 6.6_
  - **Property 5: Practice isolation**
  - **Validates: Requirements 6.2, 6.3, 6.4, 6.5, 6.6**

- [x] 28. Derive the round status and close the round
  - Implement `roundStatus(state, now)` returning `'open'`, `'complete'` or `'closed'`. It is `complete` when every Active_Seat is a Filled_Seat, and `open` while at least one is not and the Round_Deadline has not passed.
  - When the Round_Deadline passes and the round is not complete, it is `closed`. A round that completed earlier stays `complete`. Neither `open` nor `closed` is recorded as a loss.
  - The Round_Deadline is an argument, with no clock read. Extend `advance` to apply the close.
  - _Requirements: 8.1, 8.2, 8.3, 8.9, 8.10, 8.11, 8.13_

- [x] 29. Make a complete or closed round final
  - After a round is `complete` or `closed`, reject any later exclusion, release, replacement or ballot that would change its status or Verdict input.
  - An exclusion on a complete round returns an error and changes no seat, no status and no verdict.
  - _Requirements: 7.10, 8.7, 8.14, 12.11_

- [x] 30. Add the Verdict gate
  - Implement `requestVerdictInput(state, now)`: exactly one request on a `complete` round returns the Verdict input and stores the request record. A later request returns that record and computes nothing new.
  - A request on an `open` or `closed` round returns a `VerdictGateError` carrying the status code, now or later.
  - _Requirements: 8.4, 8.5, 8.6, 8.8, 8.12_

- [x] 31. Write the property test for Property 4: completion
  - Adding a ballot never makes a complete round incomplete.
  - A verdict request on an `open` round returns an error carrying `open` and produces no verdict input.
  - A round that completed before the round deadline stays `complete` after it.
  - _Requirements: 8.1, 8.2, 8.5, 8.7, 8.13_
  - **Property 4: Completion**
  - **Validates: Requirements 8.1, 8.2, 8.5, 8.7, 8.13**

- [x] 32. Write the property test for Property 13: round deadline
  - When the round deadline passes and the round is not complete, `roundStatus` returns `closed`, and no verdict input is produced, now or later.
  - The closed state is not a loss for any workflow. Later ballots, exclusions, releases and replacements do not change it.
  - _Requirements: 8.3, 8.9, 8.10, 8.11, 8.12, 8.14_
  - **Property 13: Round deadline**
  - **Validates: Requirements 8.3, 8.9, 8.10, 8.11, 8.12, 8.14**

- [x] 33. Write the property test for Property 14: verdict gate
  - On a complete round, the first request returns the Verdict input and every later request returns the earlier record.
  - The Verdict input holds exactly the planned total of Counted_Ballots.
  - _Requirements: 8.4, 8.6, 8.8_
  - **Property 14: Verdict gate**
  - **Validates: Requirements 8.4, 8.6, 8.8**

- [x] 34. Write the property test for Property 11: exclusion independence
  - Changing every Choice in a seat leaves that seat's exclusion decision unchanged.
  - Exclusion removes whole seats only, and a reason outside the frozen list is rejected.
  - An exclusion on a complete round returns an error and changes nothing.
  - _Requirements: 7.3, 7.4, 7.5, 7.6, 7.7, 7.10_
  - **Property 11: Exclusion independence**
  - **Validates: Requirements 7.3, 7.4, 7.5, 7.6, 7.7, 7.10**

- [x] 35. Write the property test for Property 12: release and replacement
  - The Verdict input never contains a ballot from a Released_Seat.
  - A released seat gets exactly one Replacement_Seat with the same planned ballots, held by an identity that held no seat in the round.
  - The planned ballots across Active_Seats equal the plan total after any release history. Nothing is released or replaced once the round is complete or closed.
  - _Requirements: 12.3, 12.4, 12.5, 12.8, 12.9, 12.11, 12.12, 12.13_
  - **Property 12: Release and replacement**
  - **Validates: Requirements 12.3, 12.4, 12.5, 12.8, 12.9, 12.11, 12.12, 12.13**

- [x] 36. Protect held-out tasks
  - Implement `redactForCreator` so a creator-facing output holds a task body only when its Task_Set is retired, and treats a set with an invalid retirement marker as not retired.
  - Implement `buildPracticePair` for tasks in retired sets only, and reject any other with a `HeldOutError`.
  - Hold only hash commitments for sealed tasks, with the hash function passed in so the engine imports no crypto module.
  - Example tests for each rule.
  - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7_

- [x] 37. Write the property test for Property 6: held-out isolation
  - No creator-facing output contains a task body from a Task_Set that is not retired, including a set whose retirement marker cannot be validated.
  - A Practice_Pair is built only from a retired set.
  - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.6, 10.7_
  - **Property 6: Held-out isolation**
  - **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.6, 10.7**

- [x] 38. Write the property test for Property 15: determinism and purity
  - The same arguments give identical outputs on repeated calls.
  - Operations return new values and leave their inputs unchanged, checked on deeply frozen inputs.
  - No operation reads the clock, the network, a database or ambient randomness.
  - _Requirements: 2.1, 2.3, 4.11, 9.2, 9.3, 11.1, 11.2, 11.3, 11.4, 11.5_
  - **Property 15: Determinism and purity**
  - **Validates: Requirements 2.1, 2.3, 4.11, 9.2, 9.3, 11.1, 11.2, 11.3, 11.4, 11.5**

- [ ] 39. Export the public API and add the cross-runtime check
  - Add one `index.ts` that exports only the public operations and types, and keeps `PrivateMapping` and seeds out of any browser-facing entry point.
  - Run the same fixtures in Node and in a browser-like Vitest environment and compare the outputs byte for byte.
  - _Requirements: 11.5, 13.2_

## Handed to api-contract

Requirements 13.5 to 13.10 belong to the caller, not the engine. api-contract owns them:

- 13.5: accept a Voter_Submission with exactly `pairId`, `ballotToken` and `choice`, plus the session.
- 13.6 and 13.7: build `seatId` and `evidenceClass` from stored records and `taskId` and `workflowId` from the private mapping, taking none from the client.
- 13.8: reject a submission with any extra field and record no ballot.
- 13.9: reject a `pairId` that is not in the private mapping for the voter's seat.
- 13.10: the invariant that a submission with an extra field records no ballot.

The engine side of this boundary is task 15, which takes only the server-side `Ballot`.

## Notes

- Each property-test task carries a `**Property N: <name>**` line and a `**Validates: Requirements ...**` line.
- Property names come from the Correctness Properties section of design.md.
- Requirements 13.5 to 13.10 are caller-side and are listed under "Handed to api-contract".
- The dependency graph below groups tasks into waves by the functions and types each task uses. Tasks run in numeric order, so every dependency points to a lower-numbered task.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2", "5", "6"] },
    { "id": 2, "tasks": ["3", "7", "12", "15", "21"] },
    { "id": 3, "tasks": ["4", "8", "10", "14", "16"] },
    { "id": 4, "tasks": ["9", "11", "13", "17", "18", "36"] },
    { "id": 5, "tasks": ["19", "37"] },
    { "id": 6, "tasks": ["20", "22"] },
    { "id": 7, "tasks": ["23"] },
    { "id": 8, "tasks": ["24", "28"] },
    { "id": 9, "tasks": ["25", "29", "30"] },
    { "id": 10, "tasks": ["26", "27", "31", "32", "33", "34", "35", "38"] },
    { "id": 11, "tasks": ["39"] }
  ]
}
```
