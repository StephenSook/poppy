// Testid_Contract: typed test ids and data-state values, plus the pure transition rules.
// Components and end-to-end specs take every id and state from this file.

export const VOTE_SCREEN_TEST_IDS = [
  'vote-screen',
  'vote-option-a',
  'vote-option-b',
  'vote-submit',
] as const;
export const VOTE_SCREEN_STATES = [
  'loading',
  'pair-ready',
  'submitting',
  'recorded',
  'seat-done',
  'error',
] as const;

export const REVEAL_TEST_IDS = ['reveal-view', 'reveal-link'] as const;
export const REVEAL_STATES = ['reveal-pending', 'reveal-shown'] as const;

export const SEAT_PROGRESS_TEST_IDS = ['seat-progress', 'seat-progress-count'] as const;
export const VERDICT_BLOCK_TEST_IDS = ['verdict-block', 'verdict-label', 'verdict-icon'] as const;
export const JUDGE_DOOR_TEST_IDS = ['judge-door', 'judge-door-enter'] as const;

export const PRACTICE_SCREEN_TEST_IDS = [
  'practice-screen',
  'practice-option-a',
  'practice-option-b',
  'practice-choice-left',
  'practice-choice-right',
  'practice-choice-tie',
  'practice-next',
] as const;
export const PRACTICE_SCREEN_STATES = [
  'loading',
  'pair-ready',
  'submitting',
  'reveal-shown',
  'error',
] as const;

export type PracticeScreenTestId = (typeof PRACTICE_SCREEN_TEST_IDS)[number];
export type PracticeScreenState = (typeof PRACTICE_SCREEN_STATES)[number];
export type VoteScreenTestId = (typeof VOTE_SCREEN_TEST_IDS)[number];
export type VoteScreenState = (typeof VOTE_SCREEN_STATES)[number];
export type RevealTestId = (typeof REVEAL_TEST_IDS)[number];
export type RevealState = (typeof REVEAL_STATES)[number];
export type SeatProgressTestId = (typeof SEAT_PROGRESS_TEST_IDS)[number];
export type VerdictBlockTestId = (typeof VERDICT_BLOCK_TEST_IDS)[number];
export type JudgeDoorTestId = (typeof JUDGE_DOOR_TEST_IDS)[number];

/** Every state the transition function can hold. */
export type ArenaState = VoteScreenState | RevealState;

export type VoterKind = 'counted' | 'practice';

export interface RevealContext {
  readonly voterKind: VoterKind;
  /** Supplied by the API layer. A missing signal is passed as false. */
  readonly availability: boolean;
}

export type ArenaEvent =
  | { type: 'LOAD' }
  | { type: 'PAIR_READY' }
  | { type: 'SUBMIT' }
  | { type: 'RECORDED' }
  | { type: 'SEAT_DONE' }
  | { type: 'ERROR' }
  | { type: 'RETRY' }
  | { type: 'NEXT_PAIR'; voterKind: VoterKind }
  | { type: 'OPEN_REVEAL_LINK'; context: RevealContext }
  | { type: 'AVAILABILITY_UPDATED'; context: RevealContext };

export interface SurfaceAttrs<TestId extends string, State extends string> {
  readonly 'data-testid': TestId;
  readonly 'data-state': State;
}

function assertListed(list: readonly string[], value: string, what: string): void {
  if (!list.includes(value)) {
    throw new RangeError(`${what} is not in the Testid_Contract: ${value}`);
  }
}

/** Attributes for a surface that has a state list. Both values must come from the lists. */
export function surfaceAttrs(
  surface: VoteScreenTestId,
  state: VoteScreenState,
): SurfaceAttrs<VoteScreenTestId, VoteScreenState>;
export function surfaceAttrs(
  surface: RevealTestId,
  state: RevealState,
): SurfaceAttrs<RevealTestId, RevealState>;
export function surfaceAttrs(
  surface: 'practice-screen',
  state: PracticeScreenState,
): SurfaceAttrs<'practice-screen', PracticeScreenState>;
export function surfaceAttrs(surface: string, state: string): SurfaceAttrs<string, string> {
  assertListed(
    [...VOTE_SCREEN_TEST_IDS, ...REVEAL_TEST_IDS, ...PRACTICE_SCREEN_TEST_IDS],
    surface,
    'test id',
  );
  assertListed([...VOTE_SCREEN_STATES, ...REVEAL_STATES, ...PRACTICE_SCREEN_STATES], state, 'state');
  return { 'data-testid': surface, 'data-state': state };
}

/** Availability is read from the event only. A missing value counts as false. */
function isAvailable(context: RevealContext | undefined): boolean {
  return context?.availability === true;
}

/**
 * Pure transition function. It reads availability from the event and never computes it.
 * Any rejected or unlisted (state, event, guard) combination returns the prior state.
 */
export function transition(state: ArenaState, event: ArenaEvent): ArenaState {
  switch (state) {
    case 'loading':
      if (event.type === 'LOAD') return 'loading';
      if (event.type === 'PAIR_READY') return 'pair-ready';
      if (event.type === 'SEAT_DONE') return 'seat-done';
      return state;
    case 'pair-ready':
      return event.type === 'SUBMIT' ? 'submitting' : state;
    case 'submitting':
      if (event.type === 'RECORDED') return 'recorded';
      if (event.type === 'ERROR') return 'error';
      return state;
    case 'error':
      return event.type === 'RETRY' ? 'loading' : state;
    case 'recorded':
      if (event.type === 'NEXT_PAIR') return 'loading';
      if (event.type === 'SEAT_DONE') return 'seat-done';
      if (
        event.type === 'OPEN_REVEAL_LINK' &&
        event.context?.voterKind === 'practice' &&
        isAvailable(event.context)
      ) {
        return 'reveal-shown';
      }
      return state;
    case 'seat-done':
      if (event.type === 'OPEN_REVEAL_LINK' && event.context?.voterKind === 'counted') {
        return isAvailable(event.context) ? 'reveal-shown' : 'reveal-pending';
      }
      return state;
    case 'reveal-pending':
      if (event.type === 'AVAILABILITY_UPDATED' && isAvailable(event.context)) {
        return 'reveal-shown';
      }
      return state;
    case 'reveal-shown':
      if (event.type === 'NEXT_PAIR' && event.voterKind === 'practice') return 'loading';
      return state;
  }
}
