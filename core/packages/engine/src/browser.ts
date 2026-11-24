/**
 * The browser-facing entry point (`@poppy/engine/browser`).
 *
 * It exports what a voter-facing page may hold: plan checks, the pair view round trip, round
 * and seat state, ballot recording for counted seats, verdict input and release rules.
 *
 * It never exports, by name or by type:
 * - PrivateMapping, or any operation or type that takes or returns one (buildPairView,
 *   BuiltPair, translateRecordedBallot, tally, TallyHistoryEntry, SideAssignment).
 * - Seeds and seeded generators (createGenerator, resolveGenerator, countedRoundSeed,
 *   practiceSeed, createPracticeGenerator, buildSchedule, assignSides, buildPracticePair).
 * - The held-out task set handling (isRetired, redactForCreator, REDACTED_TEXT and its types),
 *   which works on sealed task text.
 *
 * Internal helpers (translateChoice, armResultToChoice, translateBallotRecord, recordBallot,
 * checkRoundDeadline) are not exported from any entry point. The only writer of counted ballots
 * is recordSeatBallot.
 *
 * The full server-side surface is `index.ts`. browser.test.ts checks this list against it.
 */
export type {
  Arm,
  Ballot,
  Choice,
  EvidenceClass,
  PairView,
  Result,
  RoundPlan,
  VoterBallotSubmission,
} from './types.js';
export { ENGINE_ERROR_CODES, engineError } from './errors.js';
export type { EngineError, EngineErrorCode } from './errors.js';
export { DEFAULT_ROUND_PLAN, MAX_TASKS_PER_WORKFLOW_PER_SEAT, validatePlan } from './plan.js';
export type { PartialRoundPlan } from './plan.js';
export type { ScheduledBallot, SeatPlan, SeatSchedule } from './schedule.js';
export { parsePairView, serializePairView } from './blinding.js';
export { emptyRoundState } from './ballots.js';
export type { RecordedBallot, RoundState, VerdictRequestRecord } from './ballots.js';
export { requestVerdictInput } from './verdict.js';
export type { VerdictRequestResult } from './verdict.js';
export { closeSeat, createRoundState, recordSeatBallot, requestSeat } from './seats.js';
export type { SeatCloseOutcome, SeatCloseResult, SeatRequestResult, SeatScheduleEntry, SeatState, SeatStatus } from './seats.js';
export { decideSeatExclusion, excludeSeat, validateExclusionRules } from './exclusion.js';
export type { ExclusionRecord, ExclusionRule, SeatExclusionInput } from './exclusion.js';
export { advance, createReplacementSeat } from './release.js';
export type { ReplacementResult } from './release.js';
export { roundStatus } from './round.js';
export type { RoundStatus } from './round.js';
export { selectVerdictBallots } from './evidence.js';
export type { VerdictBallots } from './evidence.js';
export { restoreRoundState } from './restore.js';
