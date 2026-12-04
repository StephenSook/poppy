/**
 * The full public surface of the engine, for server-side code.
 *
 * This entry includes PrivateMapping and the seed and generator operations, so no browser bundle
 * may import it. Browser code imports `@poppy/engine/browser` (browser.ts), which leaves those out.
 *
 * Internal helpers (translateChoice, armResultToChoice, translateBallotRecord, recordBallot,
 * checkRoundDeadline) and the four internal rating functions (computeWith, drawTaskIndex,
 * drawMultiplicities, rankFor) are exported from no entry point. The only writer of counted ballots is
 * recordSeatBallot.
 */
export type {
  Arm,
  Ballot,
  Choice,
  EvidenceClass,
  PairView,
  PrivateMapping,
  Result,
  RoundPlan,
  VoterBallotSubmission,
} from './types.js';
export { ENGINE_ERROR_CODES, engineError } from './errors.js';
export type { EngineError, EngineErrorCode } from './errors.js';
export { DEFAULT_ROUND_PLAN, MAX_TASKS_PER_WORKFLOW_PER_SEAT, validatePlan } from './plan.js';
export type { PartialRoundPlan } from './plan.js';
export { createGenerator, resolveGenerator } from './random.js';
export type { Seed, SeededGenerator } from './random.js';
export { buildSchedule } from './schedule.js';
export type { ScheduledBallot, SeatPlan, SeatSchedule } from './schedule.js';
export { assignSides } from './sides.js';
export type { SeatPairInput, SideAssignment, SidePlacement } from './sides.js';
export { buildPairView, parsePairView, serializePairView } from './blinding.js';
export type { BuiltPair, IdSource, PairOutputs } from './blinding.js';
export { emptyRoundState } from './ballots.js';
export type { RecordedBallot, RoundState, VerdictRequestRecord } from './ballots.js';
export { requestVerdictInput } from './verdict.js';
export type { VerdictRequestResult } from './verdict.js';
export { closeSeat, createRoundState, recordSeatBallot, requestSeat } from './seats.js';
export { decideSeatExclusion, excludeSeat, validateExclusionRules } from './exclusion.js';
export type { ExclusionRecord, ExclusionRule, SeatExclusionInput } from './exclusion.js';
export { advance, createReplacementSeat } from './release.js';
export type { ReplacementResult } from './release.js';
export { roundStatus } from './round.js';
export type { RoundStatus } from './round.js';
export { selectVerdictBallots } from './evidence.js';
export type { VerdictBallots } from './evidence.js';
export { tally } from './tally.js';
export type { TallyCounts, TallyHistoryEntry, TaskTally, Tally, WorkflowTally } from './tally.js';
export { restoreRoundState } from './restore.js';
export type { SeatCloseOutcome, SeatCloseResult, SeatRequestResult, SeatScheduleEntry, SeatState, SeatStatus } from './seats.js';
export { translateRecordedBallot } from './translate.js';
export type { ArmResult } from './translate.js';
export { buildPracticePair, isRetired, normalizeTaskBody, redactForCreator, REDACTED_TEXT } from './heldout.js';
export type {
  CreatorFacingOutput,
  HashFn,
  PracticePair,
  PracticeRequest,
  RetirementMarker,
  RevealedTask,
  TaskCommitment,
  TaskSet,
} from './heldout.js';
export { countedRoundSeed, createPracticeGenerator, practiceSeed } from './seeds.js';
export type { CountedRoundSeed, PracticeSeed } from './seeds.js';
export {
  computeRatingVerdict,
  DEFAULT_RESAMPLE_COUNT,
  GATE_PERCENTILES_BP,
  MAX_RESAMPLE_COUNT,
  parseRatingVerdict,
  PERCENTILE_METHOD,
  recomputeRatingVerdict,
  serializeRatingVerdict,
} from './rating/index.js';
export type {
  AttemptEntry,
  BoundaryFlag,
  RatingHashFn,
  RatingInput,
  RatingRecord,
  RatingResult,
  RatingVerdict,
  RatingWorkflowEntry,
  WinShare,
} from './rating/index.js';
