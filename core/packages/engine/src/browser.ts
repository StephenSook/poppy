/**
 * The browser-facing entry point (`@poppy/engine/browser`).
 *
 * It exports only what a voter page needs: the voter types (Choice, PairView,
 * VoterBallotSubmission, Result), the error values and types, the Pair_View round trip
 * (parsePairView, serializePairView), and the plan values and checks, which hold no private
 * data.
 *
 * It never exports, by name or by type:
 * - Round state and its operations (RoundState, RecordedBallot, Ballot, the seat, ballot,
 *   exclusion, release, status, restore and verdict functions). A RoundState holds every
 *   ballot's workflowId, taskId, pairId, ballot token and seat id, so a page holding one could
 *   link a blind pair to its workflow. Rounds run on the server.
 * - PrivateMapping, or any operation or type that takes or returns one (buildPairView,
 *   BuiltPair, translateRecordedBallot, tally, TallyHistoryEntry, SideAssignment).
 * - Seeds and seeded generators (createGenerator, resolveGenerator, countedRoundSeed,
 *   practiceSeed, createPracticeGenerator, buildSchedule, assignSides, buildPracticePair).
 * - The held-out task set handling (isRetired, redactForCreator, REDACTED_TEXT and its types),
 *   which works on sealed task text.
 *
 * Internal helpers (translateChoice, armResultToChoice, translateBallotRecord, recordBallot,
 * checkRoundDeadline) are not exported from any entry point.
 *
 * The full server-side surface is `index.ts`. browser.test.ts checks this list.
 */
export type { Choice, PairView, Result, RoundPlan, VoterBallotSubmission } from './types.js';
export { ENGINE_ERROR_CODES, engineError } from './errors.js';
export type { EngineError, EngineErrorCode } from './errors.js';
export { DEFAULT_ROUND_PLAN, MAX_TASKS_PER_WORKFLOW_PER_SEAT, validatePlan } from './plan.js';
export type { PartialRoundPlan } from './plan.js';
export { parsePairView, serializePairView } from './blinding.js';
