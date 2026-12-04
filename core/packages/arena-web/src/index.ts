export {
  ArenaConfigError,
  HEADING_MAX_LENGTH,
  STATUS_LINE_MAX_LENGTH,
  validateArenaConfig,
} from './arenaConfig.ts';
export type { ArenaConfig, ArenaConfigField, OutputKind } from './arenaConfig.ts';
export {
  JUDGE_SESSION_TOKEN_KEY,
  SESSION_ROLE_KEY,
  SESSION_TOKEN_KEY,
  authHeader,
  clearJudgeSessionToken,
  clearSessionToken,
  getJudgeSessionToken,
  getSessionRole,
  getSessionToken,
  judgeAuthHeader,
  sessionKeyTag,
  setJudgeSessionToken,
  setSessionRole,
  setSessionToken,
  storeRedeemedSession,
} from './session.ts';
export type { SessionRole } from './session.ts';
export { IDEMPOTENCY_KEY_HEADER, createClaimKey } from './lib/idempotency.ts';
export { useArenas } from './hooks/useArenas.ts';
export { useStatus } from './hooks/useStatus.ts';
export {
  RUNS_NOT_MEASURED_TEXT,
  SPEND_NOT_MEASURED_TEXT,
  formatStatusLine,
} from './lib/statusLine.ts';
export type { StatusLineText, StatusResponse } from './lib/statusLine.ts';
export { rowLabel } from './lib/rowLabel.ts';
export { redeemRequest, useRedeem } from './hooks/useRedeem.ts';
export { claimSeatRequest, useNextPair, useSeat } from './hooks/useSeat.ts';
export { submitBallotRequest, useBallot, useSeatProgress } from './hooks/useBallot.ts';
export type { BallotInput } from './hooks/useBallot.ts';
export { useVerdictList } from './hooks/useVerdictList.ts';
export { useVerdict } from './hooks/useVerdict.ts';
export { unwrap } from './lib/unwrap.ts';
export { createArenaQueryClient, shouldRetryQuery } from './lib/queryClient.ts';
export type { SuccessBody } from './lib/unwrap.ts';
export { BOOT_ERROR_TEST_ID, bootArenaClient, bootErrorMessage } from './boot.ts';
export {
  CONFLICT_REASON_MESSAGE,
  NEXT_STEP_BY_TYPE,
  NON_PROBLEM_MESSAGE,
  isNotCompleteProblem,
} from './lib/errorMapping.ts';
export type { ClientProblem, ClientProblemType, NextStepMessage } from './lib/errorMapping.ts';
export { arenaMatchesConfig } from './lib/arenaFilter.ts';
export { HOME_EMPTY_TEXT, HOME_INTRO_TEXT, HOME_LIGHTS_OUT, HOME_TEST_IDS, HomeScreen } from './screens/HomeScreen.tsx';
export {
  JOIN_HALLOWEEN_TEXT,
  JOIN_NO_ROUND_TEXT,
  JOIN_TEST_IDS,
  JoinScreen,
} from './screens/JoinScreen.tsx';
export {
  JUDGE_DOOR_LOCAL_IDS,
  JUDGE_DOOR_NO_ROUND_TEXT,
  JudgeDoorScreen,
} from './screens/JudgeDoorScreen.tsx';
export { VOTE_LABELS, VoteScreen } from './screens/VoteScreen.tsx';
export {
  REVEAL_PENDING_TEXT,
  SEAT_DONE_TEXT,
  SeatDoneScreen,
} from './screens/SeatDoneScreen.tsx';
export { revealAvailabilityFrom, useRevealContext } from './hooks/useRevealContext.ts';
export {
  VERDICT_EMPTY_TEXT,
  VERDICT_LIGHTS_OUT,
  VERDICT_LOAD_MORE_TEXT,
  VERDICT_NOT_COMPLETE_TEXT,
  VERDICT_SCREEN_TEST_IDS,
  VERDICT_UNREADABLE_TEXT,
  VerdictScreen,
} from './screens/VerdictScreen.tsx';
export type { VerdictScreenProps } from './screens/VerdictScreen.tsx';
export {
  VERDICT_BLOCK_EXTRA_IDS,
  VERDICT_LISTED_TEXT,
  VERDICT_NOT_LISTED_TEXT,
  VerdictBlock,
  countedBallotsN,
  formatShare,
} from './components/VerdictBlock.tsx';
export type { VerdictBlockProps } from './components/VerdictBlock.tsx';
export { INTERVAL_BAR_TEST_IDS, IntervalBar, shareToPercent } from './components/IntervalBar.tsx';
export type { IntervalBarProps } from './components/IntervalBar.tsx';
export { verdictAsOf } from './lib/verdictAsOf.ts';
export {
  VERIFY_BUTTON_TEXT,
  VERIFY_DIFFERENT_TEXT,
  VERIFY_FAILED_TEXT,
  VERIFY_NO_BYTE_TEXT,
  VERIFY_SAME_TEXT,
  VERIFY_TEST_IDS,
  VerifyCheck,
} from './components/VerifyCheck.tsx';
export { firstDifference } from './lib/diffBytes.ts';
export type { ByteDiff } from './lib/diffBytes.ts';
export { sha256Hex } from './lib/hash.ts';
export { compareBytes, mapRecomputeToRatingInput, verifyVerdict } from './lib/verifyVerdict.ts';
export type { VerifyOutcome } from './lib/verifyVerdict.ts';
export { OutputPane, OutputPaneGroup, buildSandboxAttr } from './components/OutputPane.tsx';
export type { OutputPaneProps } from './components/OutputPane.tsx';
export {
  DESKTOP_BREAKPOINT_PX,
  PANE_GRID_CLASS,
  PANE_GROUP_CLASS,
  PANE_LAYOUT_CSS,
  layoutFor,
} from './lib/layout.ts';
export type { PaneLayout } from './lib/layout.ts';
export { ArenaRoot } from './components/ArenaRoot.tsx';
export { StatusBand, STATUS_BAND_TEST_IDS } from './components/StatusBand.tsx';
export { BloomFooter } from './components/BloomFooter.tsx';
export { useHeadingFocus } from './hooks/useHeadingFocus.ts';
export {
  REDUCED_MOTION_CLASS,
  REDUCED_MOTION_CSS,
  prefersReducedMotion,
} from './lib/reducedMotion.ts';
export { choiceForKey } from './lib/keys.ts';
export type { Choice } from './lib/keys.ts';
export { useChoiceKeys } from './hooks/useChoiceKeys.ts';
export { ERROR_PANEL_TEST_IDS, ErrorPanel } from './components/ErrorPanel.tsx';
export type { ErrorPanelProps } from './components/ErrorPanel.tsx';
export { GhostMark } from './components/GhostMark.tsx';
export type { GhostMarkProps } from './components/GhostMark.tsx';
export {
  JUDGE_DOOR_TEST_IDS,
  PRACTICE_SCREEN_STATES,
  PRACTICE_SCREEN_TEST_IDS,
  REVEAL_STATES,
  REVEAL_TEST_IDS,
  SEAT_PROGRESS_TEST_IDS,
  VERDICT_BLOCK_TEST_IDS,
  VOTE_SCREEN_STATES,
  VOTE_SCREEN_TEST_IDS,
  surfaceAttrs,
  transition,
} from '../testids.ts';
export {
  PRACTICE_NEVER_COUNTS_TEXT,
  PRACTICE_SEEN_EVERY_PAIR_TEXT,
  PRACTICE_LABELS,
  PracticeScreen,
} from './screens/PracticeScreen.tsx';
export { VERDICT_RULE_TEXT } from './lib/verdictRule.ts';
export { usePracticeBallot, usePracticeNextPair } from './hooks/usePractice.ts';
export type {
  ArenaEvent,
  ArenaState,
  PracticeScreenState,
  PracticeScreenTestId,
  JudgeDoorTestId,
  RevealContext,
  RevealState,
  RevealTestId,
  SeatProgressTestId,
  SurfaceAttrs,
  VerdictBlockTestId,
  VoteScreenState,
  VoteScreenTestId,
  VoterKind,
} from '../testids.ts';
