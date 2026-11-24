# Requirements Document

## Introduction

arena-core is the blind-vote engine of poppy. It lives in `core/packages/engine` and is pure TypeScript. It has no network access, no database access and no clock reads. Time and the random seed are passed in as arguments, so the same inputs give the same outputs in the browser and on the server.

The engine covers blinding, side assignment, round planning, seat rules, ballot recording, evidence classes, seat exclusion, seat replacement, round completion, the round deadline, tally recomputation, held-out task protection, seed secrecy and the ballot input boundary. The rating fit and intervals belong to the rating-engine spec. HTTP routes belong to the api-contract spec. Storage belongs to the data-model spec.

Plan arithmetic used throughout this document:

- Total ballots in a round = seats x ballots per seat = workflows x tasks per workflow x counted ballots per task per workflow.
- Default plan: 40 x 12 = 480 = 3 x 20 x 8.
- 25-seat plan: 25 x 12 = 300 = 3 x 20 x 5.
- Ballots per seat = workflows x tasks per workflow per seat. Default: 12 = 3 x 4.
- Per-voter cap per workflow = 4. Default plan: 40 seats x 4 = 160 = 20 tasks x 8 ballots. 25-seat plan: 25 x 4 = 100 = 20 tasks x 5 ballots.

Decision: "all 12 tasks different" means the 12 task identities in one seat are pairwise distinct, including across workflows.

## Glossary

- **Engine**: The `core/packages/engine` package. Pure TypeScript with no network, database or clock access.
- **Arena**: A contest in which workflows are compared against the plain model on hidden tasks.
- **Round**: One run of an Arena with a fixed Round_Plan.
- **Round_Plan**: The per-round parameters: workflows per arena, tasks per workflow, counted ballots per task per workflow, seats, ballots per seat, and tasks per workflow per seat.
- **Seat**: One slot in a Round that a study identity fills by casting a fixed set of ballots.
- **Active_Seat**: A Seat that is not a Released_Seat. The Round has exactly the planned number of Active_Seats.
- **Study_Identity**: The identifier of one real person taking part in a Round.
- **Seat_Deadline**: The time by which all of a Seat's ballots must be cast. It is passed in as an argument.
- **Round_Deadline**: The time at which a Round that is not complete closes. It is passed in as an argument.
- **Seat_Close**: The moment a Seat has all its ballots cast, or its Seat_Deadline has passed.
- **Filled_Seat**: A Seat whose ballots are all cast before its Seat_Deadline, whose exclusion decision has been made, and that is neither excluded nor released.
- **Released_Seat**: A Seat that was excluded, or whose Seat_Deadline passed before all its ballots were cast, and whose ballot schedule was given to a Replacement_Seat.
- **Replacement_Seat**: A new Seat that takes over the ballot schedule of one Released_Seat and is held by a different Study_Identity.
- **Server**: The trusted side that calls the Engine, stores records and holds the private mapping. It is never the browser for a Counted_Round.
- **Counted_Round**: A Round whose Ballots can be Counted_Ballots.
- **Counted_Round_Seed**: The seed behind side assignment and opaque ids for a Counted_Round. It is server-only.
- **Practice_Seed**: The seed behind a Practice_Pair built in a browser. It is separate from every Counted_Round_Seed.
- **Voter_Submission**: What a client sends to cast a vote: `pairId`, `ballotToken` and `choice`, plus the voter's session.
- **Ballot**: One recorded choice by a voter on one Pair_View.
- **Choice**: One of `left`, `right` or `tie`.
- **Ballot_Token**: An opaque unique token that identifies one Ballot submission.
- **Evidence_Class**: One of `counted`, `judge` or `guest`.
- **Counted_Ballot**: A Ballot with Evidence_Class `counted`.
- **Pair_View**: The voter-facing record of one comparison. It holds opaque ids and two outputs.
- **Arm**: The side of a comparison that is either a workflow or the plain model.
- **Side_Label**: The record of which Arm sits on the left or right.
- **Seeded_Generator**: A deterministic random generator built from a seed passed in to the Engine.
- **Exclusion_Rule**: A reason for excluding a Seat. The list of Exclusion_Rules is an input to the Round, fixed before the Round starts and frozen when it starts.
- **Verdict**: The result computed once for a complete Round.
- **Round_State**: One of `complete` or `not enough votes yet`. The state `not enough votes yet` is open until the Round_Deadline passes. If the Round is not complete when the Round_Deadline passes, the Round closes and `not enough votes yet` is its final state.
- **Task_Set**: A group of hidden tasks used in a Round. A Round has one Task_Set, and all workflows of the Round share that one Task_Set, so every workflow is compared on the same tasks.
- **Retired_Task_Set**: A Task_Set that has been marked retired, so its task bodies may be shown.
- **Practice_Pair**: A Pair_View built for practice, which never changes a listing.
- **Listing**: The sale status of a workflow. Only a Verdict on a complete Round can change it.

## Requirements

### Requirement 1: Blind Pair Views

**User Story:** As a voter, I want to see only two outputs with no hints about their source, so that my vote is blind.

#### Acceptance Criteria

1. THE Engine SHALL build each Pair_View from exactly two outputs and opaque ids.
2. THE Engine SHALL omit the Arm, creator, workflow id, workflow version, model name, baseline flag and Side_Label from every Pair_View.
3. THE Engine SHALL generate the opaque ids in a Pair_View so that no id can be derived from the workflow id, creator or Arm without a separate private mapping.
4. WHEN a Pair_View is serialized, THE Engine SHALL produce output that contains no field named for the Arm, creator, workflow id, workflow version, model name, baseline flag or Side_Label.
5. THE Engine SHALL keep the private mapping from opaque ids to Arm and Side_Label in a type separate from the Pair_View type.
6. FOR ALL Pair_Views built from any input, serializing then parsing a Pair_View SHALL produce an equivalent Pair_View (round-trip property).
7. FOR ALL pairs of inputs that differ only in Arm, creator, workflow id, workflow version, model name or baseline flag, THE Engine SHALL produce Pair_Views that are identical except for the outputs and opaque ids (blinding invariant).

### Requirement 2: Side Assignment

**User Story:** As a buyer, I want left and right to be assigned by chance and balanced, so that position bias does not decide the result.

#### Acceptance Criteria

1. THE Engine SHALL accept a Seeded_Generator as an argument for every side assignment.
2. THE Engine SHALL derive each Side_Label only from the Seeded_Generator.
3. WHEN the same seed and the same inputs are given twice, THE Engine SHALL return identical side assignments (determinism).
4. WHEN sides are assigned for one Seat, THE Engine SHALL place the workflow Arm on the left in exactly half of the Seat's Pair_Views, with a difference of at most 1 when the number of Pair_Views is odd.
5. WHEN sides are assigned for one Seat, THE Engine SHALL balance the workflow Arm across left and right within each workflow so that the counts differ by at most 1.
6. THE Engine SHALL use no source of randomness other than the Seeded_Generator.
7. IF no Seeded_Generator is supplied, THEN THE Engine SHALL return a validation error and assign no sides.

### Requirement 3: Round Plan

**User Story:** As a founder, I want each round to have a validated plan, so that every seat and every task gets the intended number of ballots.

#### Acceptance Criteria

1. THE Engine SHALL accept a Round_Plan with these fields: workflows per arena, tasks per workflow, counted ballots per task per workflow, seats, ballots per seat, and tasks per workflow per seat.
2. WHERE a Round_Plan field is not supplied, THE Engine SHALL use the default: 3 workflows per arena, 20 tasks per workflow, 8 counted ballots per task per workflow, 40 seats, 12 ballots per seat and 4 tasks per workflow per seat.
3. WHEN a Round_Plan is validated, THE Engine SHALL accept the plan only if seats x ballots per seat equals workflows per arena x tasks per workflow x counted ballots per task per workflow.
4. WHEN a Round_Plan is validated, THE Engine SHALL accept the plan only if ballots per seat equals workflows per arena x tasks per workflow per seat.
5. WHEN a Round_Plan is validated, THE Engine SHALL accept the plan only if seats x tasks per workflow per seat equals tasks per workflow x counted ballots per task per workflow.
6. THE Engine SHALL accept the default plan (40 seats, 12 ballots per seat, 480 ballots in total).
7. THE Engine SHALL accept the 25-seat plan (20 tasks per workflow, 5 counted ballots per task per workflow, 25 seats, 12 ballots per seat, 300 ballots in total).
8. IF a Round_Plan fails any check in criteria 3, 4 or 5, THEN THE Engine SHALL return an error that names the failing check and the values involved.
9. IF a Round_Plan field is not a positive integer, THEN THE Engine SHALL return a validation error that names the field.
10. IF tasks per workflow per seat is greater than 4, THEN THE Engine SHALL reject the Round_Plan.
11. WHEN a valid Round_Plan is given, THE Engine SHALL produce a seat schedule in which every task of every workflow appears in exactly the planned number of counted ballots, and every Seat has exactly the planned number of ballots.
12. FOR ALL valid Round_Plans, the sum of planned ballots across all Seats SHALL equal workflows per arena x tasks per workflow x counted ballots per task per workflow (invariant).
13. IF workflows per arena x tasks per workflow per seat is greater than tasks per workflow, THEN THE Engine SHALL reject the Round_Plan with a plan error that names the check `distinct-tasks-per-seat` and the values involved, because a Seat cannot hold pairwise different tasks drawn from the one Task_Set shared by the workflows of the Round.

### Requirement 4: Seat Rules

**User Story:** As a buyer, I want each person to hold one seat and see each task once, so that no single voter has outsized weight.

#### Acceptance Criteria

1. WHEN a Study_Identity requests a Seat in an Arena round that it already holds a Seat in, THE Engine SHALL return the existing Seat and create no second Seat.
2. THE Engine SHALL assign at most one Seat per Study_Identity per Arena round.
3. THE Engine SHALL schedule at most 4 counted ballots per Seat on any one workflow.
4. THE Engine SHALL schedule 12 pairwise different task identities in each default-plan Seat, with 4 tasks for each of the 3 workflows.
5. THE Engine SHALL show no task more than once within one Seat.
6. IF a ballot would be the fifth counted ballot by one Seat on one workflow, THEN THE Engine SHALL reject the ballot with an error.
7. IF a ballot would repeat a task already shown in the same Seat, THEN THE Engine SHALL reject the ballot with an error.
8. IF a Study_Identity requests a Seat after all Seats in the Round are held, THEN THE Engine SHALL return an error that states no Seat is available.
9. WHEN the Seat_Deadline has not passed and all of a Seat's ballots are cast and the exclusion decision for the Seat has been made and the Seat is not excluded, THE Engine SHALL mark the Seat as a Filled_Seat.
10. IF the Seat_Deadline has passed before all of a Seat's ballots are cast, THEN THE Engine SHALL not mark the Seat as a Filled_Seat and SHALL release the Seat under Requirement 12.
11. THE Engine SHALL receive the current time as an argument and SHALL make no clock read.
12. IF a counted ballot names a workflow and task that are not an unused scheduled entry of its own Seat, THEN THE Engine SHALL reject the ballot with an error, where a scheduled entry is a (workflow id, task id) pair resolved from the workflow ids of the Round and the task ids of its one shared Task_Set, which the caller supplies when the Seats of the Round are set up.

### Requirement 5: Ballot Recording

**User Story:** As a voter, I want my vote recorded once even if my browser retries, so that a network retry cannot double my vote.

#### Acceptance Criteria

1. THE Engine SHALL accept a Choice only of `left`, `right` or `tie`.
2. IF a Choice has any other value, THEN THE Engine SHALL reject the Ballot with a validation error.
3. WHEN a Ballot with a Ballot_Token that is already recorded is submitted again, THE Engine SHALL store one Ballot for that Ballot_Token.
4. FOR ALL Ballot sequences, recording the same Ballot twice SHALL produce the same recorded state as recording it once (idempotence).
5. IF a Ballot is submitted again with an existing Ballot_Token and a different Choice, THEN THE Engine SHALL keep the first recorded Ballot and return a conflict error.
6. THE Engine SHALL translate each Choice into a result for the workflow Arm or the plain-model Arm only inside the private mapping, after the Ballot is recorded.
7. FOR ALL recorded Ballots, translating a Choice to an Arm result and back with the same private mapping SHALL return the original Choice (round-trip property).

### Requirement 6: Evidence Classes

**User Story:** As a buyer, I want only real counted votes to decide a listing, so that practice votes cannot inflate a workflow.

#### Acceptance Criteria

1. THE Engine SHALL tag each Ballot with exactly one Evidence_Class: `counted`, `judge` or `guest`.
2. WHEN a Verdict is computed, THE Engine SHALL use only Counted_Ballots that belong to Filled_Seats.
3. THE Engine SHALL exclude `judge` and `guest` Ballots from every Verdict input.
4. THE Engine SHALL leave every Listing unchanged by `judge` and `guest` Ballots.
5. FOR ALL ballot histories, adding or removing any number of `judge` or `guest` Ballots SHALL leave the Verdict input unchanged (metamorphic property).
6. FOR ALL ballot histories, adding Counted_Ballots from a Seat that is not a Filled_Seat SHALL leave the Verdict input unchanged (metamorphic property).
7. IF a Ballot has no Evidence_Class or an unknown Evidence_Class, THEN THE Engine SHALL reject the Ballot with a validation error.

### Requirement 7: Seat Exclusion

**User Story:** As a founder, I want seats excluded only for reasons fixed in advance and without looking at the vote direction, so that exclusion cannot tilt a result.

#### Acceptance Criteria

1. THE Engine SHALL accept a list of Exclusion_Rules fixed before the Round starts.
2. WHEN the Round starts, THE Engine SHALL freeze the list of Exclusion_Rules for that Round.
3. IF an exclusion is requested with a reason that is not in the frozen list, THEN THE Engine SHALL reject the exclusion with an error.
4. WHEN a Seat is excluded, THE Engine SHALL exclude all of that Seat's Ballots from the Verdict input.
5. THE Engine SHALL evaluate each Exclusion_Rule on inputs that contain no Choice and no Arm result.
6. FOR ALL ballot histories, changing every Choice in a Seat SHALL leave that Seat's exclusion decision unchanged (invariant).
7. THE Engine SHALL exclude whole Seats only and SHALL not exclude individual Ballots.
8. WHEN a Seat is excluded, THE Engine SHALL record the Seat id and the Exclusion_Rule that applied.
9. WHEN a Seat reaches Seat_Close, THE Engine SHALL decide its exclusion before the Seat can be marked as a Filled_Seat.
10. IF an exclusion is requested for a Round whose Round_State is complete, THEN THE Engine SHALL return an error and SHALL change no Seat, no Round_State and no Verdict.

### Requirement 8: Round Completion and Verdict Gate

**User Story:** As a buyer, I want a verdict only when the round is complete, so that partial data never decides a sale.

#### Acceptance Criteria

1. WHEN every Active_Seat in the Round is a Filled_Seat, THE Engine SHALL set the Round_State to complete.
2. WHILE at least one Active_Seat in the Round is not a Filled_Seat and the Round_Deadline has not passed, THE Engine SHALL set the Round_State to `not enough votes yet`.
3. THE Engine SHALL treat `not enough votes yet` as a state and SHALL not record it as a loss for any workflow.
4. WHEN the Round_State is complete and no Verdict has been requested for the Round, THE Engine SHALL permit exactly one Verdict request.
5. IF a Verdict is requested while the Round_State is `not enough votes yet`, THEN THE Engine SHALL return an error that states the Round_State and SHALL compute no Verdict.
6. IF a Verdict is requested for a Round that already has a Verdict request, THEN THE Engine SHALL return the earlier result and SHALL compute no second Verdict.
7. WHEN the Round_State is complete, THE Engine SHALL treat the Round and its Verdict as final, so that no later exclusion, release, replacement or Ballot changes the Round_State or the Verdict.
8. FOR ALL Rounds, the Verdict input SHALL contain exactly the Round_Plan's planned total of Counted_Ballots when the Round_State is complete (invariant).
9. THE Engine SHALL receive the Round_Deadline as an argument and SHALL make no clock read.
10. WHEN the Round_Deadline has passed and the Round_State is not complete, THE Engine SHALL close the Round with the final Round_State `not enough votes yet` and SHALL compute no Verdict.
11. THE Engine SHALL not record the final state `not enough votes yet` as a loss for any workflow.
12. IF a Verdict is requested for a closed Round, at the time of closing or at any later time, THEN THE Engine SHALL return an error that states the final Round_State and SHALL compute no Verdict.
13. WHEN a Round is complete before the Round_Deadline, THE Engine SHALL keep the Round_State complete after the Round_Deadline has passed.
14. WHEN a Round is closed, THE Engine SHALL keep its final Round_State unchanged by any later Ballot, exclusion, release or replacement.

### Requirement 9: Tally Recomputation

**User Story:** As a founder, I want tallies derived from the whole ballot history, so that counts cannot drift from the real votes.

#### Acceptance Criteria

1. THE Engine SHALL compute each tally from the full ballot history passed in.
2. THE Engine SHALL hold no running total between calls.
3. WHEN the same ballot history is passed in twice, THE Engine SHALL return identical tallies (determinism).
4. FOR ALL ballot histories, the tally SHALL be the same for any ordering of the Ballots (confluence).
5. FOR ALL ballot histories, the sum of left, right and tie counts for a workflow SHALL equal the number of Counted_Ballots from Filled_Seats for that workflow (invariant).
6. FOR ALL ballot histories, tallies computed after the Ballots are recorded with duplicates SHALL equal tallies computed after the Ballots are recorded once (idempotence).
7. THE Engine SHALL compute tallies per workflow and per task, with the plain-model result and the workflow result separated.

### Requirement 10: Held-Out Task Protection

**User Story:** As a founder, I want hidden task bodies to stay hidden until their set is retired, so that creators cannot tune workflows to the exam.

#### Acceptance Criteria

1. WHILE a Task_Set is not a Retired_Task_Set, THE Engine SHALL omit the body of every task in that Task_Set from every creator-facing output.
2. THE Engine SHALL include a task body in a creator-facing output only when the Task_Set that holds the task is a Retired_Task_Set.
3. WHEN a Practice_Pair is built, THE Engine SHALL use only a task from a Retired_Task_Set.
4. IF a Practice_Pair is requested for a task in a Task_Set that is not a Retired_Task_Set, THEN THE Engine SHALL reject the request with an error.
5. THE Engine SHALL treat sealed task text as input supplied at run time and SHALL hold only hash commitments for sealed tasks in its own source and fixtures.
6. FOR ALL creator-facing outputs built from any input, the output SHALL contain no task body from a Task_Set that is not a Retired_Task_Set (invariant).
7. IF a Task_Set has a retirement marker that cannot be validated, THEN THE Engine SHALL treat the Task_Set as not retired.

### Requirement 11: Purity and Portability

**User Story:** As a developer, I want the engine to run the same in the browser and on the server, so that results can be checked anywhere.

#### Acceptance Criteria

1. THE Engine SHALL make no network call.
2. THE Engine SHALL make no database call.
3. THE Engine SHALL make no clock read and SHALL take time as an argument.
4. THE Engine SHALL take the random seed as an argument.
5. THE Engine SHALL produce identical outputs for identical inputs in the browser and on the server.
6. THE Engine SHALL contain no word that names an app, in source, fixtures, tests or comments.
7. THE Engine SHALL contain no sealed task text in source, fixtures or tests.
8. THE Engine SHALL write the product name as `poppy` in lowercase wherever it appears.

### Requirement 12: Seat Release and Replacement

**User Story:** As a buyer, I want a seat that was excluded or left unfinished to be replaced by a new person with the same planned ballots, so that a round can still complete without a dropped seat tilting the result.

#### Acceptance Criteria

1. WHEN a Seat is excluded, THE Engine SHALL release the Seat.
2. WHEN the Seat_Deadline of a Seat passes before all of its ballots are cast, THE Engine SHALL release the Seat.
3. WHEN a Seat is released, THE Engine SHALL give that Seat's ballot schedule, with the same planned ballots, to exactly one new Replacement_Seat.
4. THE Engine SHALL give each Replacement_Seat to a Study_Identity that differs from the Study_Identity of the Released_Seat and from every other Study_Identity that holds a Seat in the Round.
5. THE Engine SHALL not give a new Seat in the same Round to a Study_Identity that held a Released_Seat.
6. THE Engine SHALL accept the Seat_Deadline of a Replacement_Seat as an argument.
7. THE Engine SHALL apply Requirements 4, 5 and 7 and this Requirement to a Replacement_Seat in the same way as to any other Seat.
8. THE Engine SHALL not mark a Released_Seat as a Filled_Seat and SHALL not count it toward Round completion.
9. THE Engine SHALL leave every Ballot of a Released_Seat out of the Verdict input.
10. IF a Ballot is submitted for a Released_Seat, THEN THE Engine SHALL reject the Ballot with an error.
11. IF a Round is complete or closed, THEN THE Engine SHALL release no Seat and create no Replacement_Seat.
12. FOR ALL valid Round_Plans and release histories, the sum of planned ballots across all Active_Seats SHALL equal the Round_Plan's planned total (invariant).
13. FOR ALL ballot histories and release histories, the Verdict input SHALL never contain a Ballot from a Released_Seat (property).

### Requirement 13: Seed Secrecy and Ballot Input

**User Story:** As a buyer, I want the side assignment seed to stay secret and a voter to send only their choice, so that nobody can unblind a round or forge the facts of a ballot.

#### Acceptance Criteria

1. THE Server SHALL keep the Counted_Round_Seed out of every voter-facing value.
2. THE Server SHALL keep the Counted_Round_Seed, and any generator state derived from it, out of every build and every value delivered to a browser for a Counted_Round.
3. WHEN a Practice_Pair is built in a browser, THE Engine SHALL use a Practice_Seed that is separate from every Counted_Round_Seed.
4. THE Engine SHALL accept a Practice_Seed only if it was not derived from any Counted_Round_Seed and no Counted_Round_Seed can be derived from it.
5. THE Server SHALL accept a Voter_Submission that carries exactly the fields `pairId`, `ballotToken` and `choice`, plus the voter's session.
6. WHEN the Server builds a Ballot from a Voter_Submission, THE Server SHALL take `seatId` and `evidenceClass` from its own stored records for the session, and SHALL take `taskId` and `workflowId` from the private mapping for the `pairId`.
7. THE Server SHALL take no value for `seatId`, `taskId`, `workflowId` or `evidenceClass` from the client.
8. IF a Voter_Submission carries any field other than `pairId`, `ballotToken`, `choice` and the session, THEN THE Server SHALL reject the submission with a validation error and SHALL record no Ballot.
9. IF the `pairId` of a Voter_Submission is not in the private mapping for the voter's Seat, THEN THE Server SHALL reject the submission with an error and SHALL record no Ballot.
10. FOR ALL Voter_Submissions that differ only in extra fields, THE Server SHALL record no Ballot for a submission that has an extra field (invariant).
