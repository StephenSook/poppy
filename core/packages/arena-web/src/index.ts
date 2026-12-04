export {
  ArenaConfigError,
  HEADING_MAX_LENGTH,
  STATUS_LINE_MAX_LENGTH,
  validateArenaConfig,
} from './arenaConfig.ts';
export type { ArenaConfig, ArenaConfigField, OutputKind } from './arenaConfig.ts';
export {
  JUDGE_DOOR_TEST_IDS,
  REVEAL_STATES,
  REVEAL_TEST_IDS,
  SEAT_PROGRESS_TEST_IDS,
  VERDICT_BLOCK_TEST_IDS,
  VOTE_SCREEN_STATES,
  VOTE_SCREEN_TEST_IDS,
  surfaceAttrs,
  transition,
} from '../testids.ts';
export type {
  ArenaEvent,
  ArenaState,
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
