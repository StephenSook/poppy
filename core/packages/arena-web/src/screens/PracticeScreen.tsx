import { ApiProblemError, type ApiNonProblemError } from '@poppy/api-client';
import { Button, textTokenPairClass } from '@poppy/ui';
import { Link } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  PRACTICE_SCREEN_STATES,
  surfaceAttrs,
  transition,
  type ArenaEvent,
  type ArenaState,
  type PracticeScreenState,
} from '../../testids.ts';
import type { ArenaConfig } from '../arenaConfig.ts';
import { ErrorPanel } from '../components/ErrorPanel.tsx';
import { OutputPane, OutputPaneGroup } from '../components/OutputPane.tsx';
import type { BallotInput } from '../hooks/useBallot.ts';
import { useChoiceKeys } from '../hooks/useChoiceKeys.ts';
import { useHeadingFocus } from '../hooks/useHeadingFocus.ts';
import { usePracticeBallot, usePracticeNextPair } from '../hooks/usePractice.ts';
import { revealAvailabilityFrom } from '../hooks/useRevealContext.ts';
import { HEADING_FOCUS_CLASS } from '../lib/focusClass.ts';
import type { Choice } from '../lib/keys.ts';
import { VERDICT_RULE_TEXT } from '../lib/verdictRule.ts';
import { clearJudgeSessionToken } from '../session.ts';

/** The exact detail the API sends when every practice pair has been seen. */
export const PRACTICE_SEEN_EVERY_PAIR_TEXT = 'You have seen every practice pair.';
export const PRACTICE_NEVER_COUNTS_TEXT = 'Practice votes never change a verdict.';

/** Visible labels. A side is always named in text, never shown by color alone. */
export const PRACTICE_LABELS = {
  left: 'Left',
  right: 'Right',
  tie: 'Tie',
  next: 'Next practice pair',
  workflow: 'Workflow',
  plain: 'Plain model',
  pickedWorkflow: 'You picked the workflow.',
  pickedPlain: 'You picked the plain model.',
  pickedTie: 'You called it a tie.',
  unreadable: 'The reveal could not be read.',
  door: 'Open the judge door',
  home: 'Go to home',
} as const;

/** Ids for the end state. Screen-local, exempt from the shared contract. */
const PRACTICE_LOCAL_IDS = {
  reveal: 'practice-reveal',
  exhausted: 'practice-exhausted',
  homeLink: 'practice-home-link',
  doorLink: 'practice-door-link',
  disclaimer: 'practice-disclaimer',
  picked: 'practice-picked',
  verdictRule: 'practice-verdict-rule',
} as const;

const body = textTokenPairClass('PracticeScreen', 'ink', 'paper');
const secondary = textTokenPairClass('PracticeScreen', 'ink-2', 'paper');
const strongFocus = 'focus-visible:outline-4 focus-visible:outline-offset-2';

type ClientError = ApiProblemError | ApiNonProblemError;

/** The one pair on screen. */
interface HeldPair {
  readonly pairId: string;
  readonly ballotToken: string;
  readonly leftOutput: string;
  readonly rightOutput: string;
  readonly leftOutputId: string;
  readonly rightOutputId: string;
}

const KEY_HINT: Record<Choice, string> = { left: '1', right: '2', tie: 'T' };
const KEY_SHORTCUT: Record<Choice, string> = { left: '1', right: '2', tie: 't' };
const CHOICE_ID = {
  left: 'practice-choice-left',
  right: 'practice-choice-right',
  tie: 'practice-choice-tie',
} as const;

function isUnauthorized(error: ClientError): boolean {
  return error instanceof ApiProblemError && error.status === 401;
}

function isExhausted(error: ClientError): boolean {
  return (
    error instanceof ApiProblemError &&
    error.status === 404 &&
    error.problem.detail === PRACTICE_SEEN_EVERY_PAIR_TEXT
  );
}

/** Which side holds the workflow, decided only by comparing ids. null when neither matches. */
function workflowSide(pair: HeldPair, workflowOutputId: string | null): 'left' | 'right' | null {
  if (workflowOutputId === null) return null;
  if (workflowOutputId === pair.leftOutputId) return 'left';
  if (workflowOutputId === pair.rightOutputId) return 'right';
  return null;
}

/** Maps the machine's state to the screen's list. 'recorded' is the instant before the reveal. */
function asPracticeState(state: ArenaState): PracticeScreenState {
  if (state === 'recorded') return 'reveal-shown';
  if (!(PRACTICE_SCREEN_STATES as readonly string[]).includes(state)) {
    throw new RangeError(`Practice_Screen reached a state outside its list: ${state}`);
  }
  return state as PracticeScreenState;
}

/** The screen's state. Every change goes through transition(); nothing else sets it. */
function useArenaState(initial: ArenaState) {
  const ref = useRef<ArenaState>(initial);
  const [state, setState] = useState<ArenaState>(initial);
  const dispatch = useCallback((event: ArenaEvent): ArenaState => {
    const next = transition(ref.current, event);
    ref.current = next;
    setState(next);
    return next;
  }, []);
  return { state, ref, dispatch };
}

/**
 * Shows one blind practice pair, records one practice ballot at a time and then says which side
 * held the workflow. Practice ballots never change a verdict.
 */
export function PracticeScreen({
  roundId,
  config,
}: {
  readonly roundId: string;
  readonly config: ArenaConfig;
}) {
  const { state, ref, dispatch } = useArenaState('loading');
  const shown = asPracticeState(state);

  const nextPair = usePracticeNextPair(roundId);
  // Only an answer fetched after this screen mounted is shown. A cached pair from an earlier
  // visit is never consumed.
  const consumedAt = useRef(Number.POSITIVE_INFINITY);
  useEffect(() => {
    if (consumedAt.current === Number.POSITIVE_INFINITY) consumedAt.current = Date.now() - 1;
  }, []);
  const [pair, setPair] = useState<HeldPair | null>(null);
  const [revealId, setRevealId] = useState<string | null>(null);
  const [picked, setPicked] = useState<Choice | null>(null);
  // Not part of PRACTICE_SCREEN_STATES: the end state when every pair has been seen.
  const [exhausted, setExhausted] = useState(false);

  const submitBallot = usePracticeBallot().mutate;
  const lastBallot = useRef<BallotInput | null>(null);
  const [ballotError, setBallotError] = useState<ClientError | null>(null);

  const [signedOut, setSignedOut] = useState(false);
  const signOut = useCallback((error: ClientError): boolean => {
    if (!isUnauthorized(error)) return false;
    clearJudgeSessionToken();
    setSignedOut(true);
    return true;
  }, []);

  const nextPairError = nextPair.isError ? (nextPair.error as ClientError) : null;

  // Consume each fresh next-pair answer once, while loading.
  useEffect(() => {
    if (ref.current !== 'loading' || !nextPair.isSuccess || nextPair.isFetching) return;
    if (nextPair.dataUpdatedAt <= consumedAt.current) return;
    consumedAt.current = nextPair.dataUpdatedAt;
    const data = nextPair.data;
    setPair({
      pairId: data.pair.pairId,
      ballotToken: data.ballotToken,
      leftOutput: data.pair.leftOutput,
      rightOutput: data.pair.rightOutput,
      leftOutputId: data.pair.leftOutputId,
      rightOutputId: data.pair.rightOutputId,
    });
    dispatch({ type: 'PAIR_READY' });
  }, [nextPair.isSuccess, nextPair.isFetching, nextPair.dataUpdatedAt, nextPair.data, ref, dispatch]);

  useEffect(() => {
    if (nextPairError === null) return;
    if (signOut(nextPairError)) return;
    if (isExhausted(nextPairError)) setExhausted(true);
  }, [nextPairError, signOut]);

  const send = useCallback(
    (input: BallotInput) => {
      setBallotError(null);
      submitBallot(
        { roundId, ballot: input },
        {
          onSuccess: (response) => {
            if (!response.recorded) return;
            dispatch({ type: 'RECORDED' });
            dispatch({
              type: 'OPEN_REVEAL_LINK',
              context: { voterKind: 'practice', availability: revealAvailabilityFrom(response) },
            });
            const id: unknown = response.reveal.workflowOutputId;
            setRevealId(typeof id === 'string' && id !== '' ? id : null);
          },
          onError: (error) => {
            dispatch({ type: 'ERROR' });
            signOut(error as ClientError);
            setBallotError(error as ClientError);
          },
        },
      );
    },
    [submitBallot, roundId, dispatch, signOut],
  );

  const choose = useCallback(
    (choice: Choice) => {
      if (ref.current !== 'pair-ready' || pair === null) return;
      if (dispatch({ type: 'SUBMIT' }) !== 'submitting') return;
      const input: BallotInput = { pairId: pair.pairId, ballotToken: pair.ballotToken, choice };
      lastBallot.current = input;
      setPicked(choice);
      send(input);
    },
    [ref, pair, dispatch, send],
  );
  useChoiceKeys(choose);

  /** Resends the failed ballot with the same pairId, ballotToken and choice. */
  const retryBallot = useCallback(() => {
    const input = lastBallot.current;
    if (input === null || ref.current !== 'error') return;
    dispatch({ type: 'RETRY' });
    dispatch({ type: 'PAIR_READY' });
    if (dispatch({ type: 'SUBMIT' }) === 'submitting') send(input);
  }, [ref, dispatch, send]);

  const goNext = useCallback(() => {
    if (dispatch({ type: 'NEXT_PAIR', voterKind: 'practice' }) !== 'loading') return;
    setPair(null);
    setRevealId(null);
    setPicked(null);
    setBallotError(null);
    lastBallot.current = null;
    void nextPair.refetch();
  }, [dispatch, nextPair]);

  const loadError = shown === 'loading' && !exhausted ? nextPairError : null;
  const showsPair = pair !== null && (shown === 'pair-ready' || shown === 'submitting');
  const side = pair !== null && shown === 'reveal-shown' ? workflowSide(pair, revealId) : null;
  const showsPanes = pair !== null && (showsPair || shown === 'reveal-shown');
  const revealed = shown === 'reveal-shown' && side !== null;
  const leftLabel = revealed
    ? side === 'left'
      ? PRACTICE_LABELS.workflow
      : PRACTICE_LABELS.plain
    : PRACTICE_LABELS.left;
  const rightLabel = revealed
    ? side === 'right'
      ? PRACTICE_LABELS.workflow
      : PRACTICE_LABELS.plain
    : PRACTICE_LABELS.right;
  const pickedText =
    picked === 'tie'
      ? PRACTICE_LABELS.pickedTie
      : picked !== null && side !== null
        ? picked === side
          ? PRACTICE_LABELS.pickedWorkflow
          : PRACTICE_LABELS.pickedPlain
        : null;

  // Focus the heading on mount and whenever what is on screen is swapped.
  const focusKey = exhausted
    ? 'exhausted'
    : signedOut
      ? 'signed-out'
      : loadError !== null
        ? 'load-error'
        : shown === 'submitting'
          ? 'pair-ready'
          : shown;
  const headingRef = useHeadingFocus(focusKey);

  return (
    <section {...surfaceAttrs('practice-screen', shown)} className={`flex flex-col gap-6 ${body.className}`}>
      <h1 ref={headingRef} tabIndex={-1} className={`heading text-h2 ${HEADING_FOCUS_CLASS}`}>
        Practice round
      </h1>

      {shown === 'loading' && loadError === null && !exhausted ? (
        <p role="status" className={`text-body ${secondary.text}`}>
          Loading
        </p>
      ) : null}

      {loadError !== null ? (
        <ErrorPanel
          error={loadError}
          {...(signedOut
            ? {}
            : {
                onRetry: () => {
                  void nextPair.refetch();
                },
              })}
        />
      ) : null}

      {exhausted ? (
        <div data-testid={PRACTICE_LOCAL_IDS.exhausted} role="status" className="flex flex-col gap-3">
          <p className="text-body">{PRACTICE_SEEN_EVERY_PAIR_TEXT}</p>
          <div>
            <Link
              to="/"
              data-testid={PRACTICE_LOCAL_IDS.homeLink}
              className={`text-body underline ${strongFocus} focus-visible:outline-poppy`}
            >
              {PRACTICE_LABELS.home}
            </Link>
          </div>
        </div>
      ) : null}

      {pair !== null && showsPanes ? (
        <OutputPaneGroup>
          <OutputPane
            kind={config.outputKind}
            output={pair.leftOutput}
            testId="practice-option-a"
            label={leftLabel}
          />
          <OutputPane
            kind={config.outputKind}
            output={pair.rightOutput}
            testId="practice-option-b"
            label={rightLabel}
          />
        </OutputPaneGroup>
      ) : null}

      {pair !== null && showsPair ? (
        <>
          <div role="group" aria-label="Your choice" className="flex flex-wrap gap-3">
            {(['left', 'right', 'tie'] as const).map((choice) => (
              <Button
                key={choice}
                type="button"
                variant="secondary"
                data-testid={CHOICE_ID[choice]}
                aria-keyshortcuts={KEY_SHORTCUT[choice]}
                className={strongFocus}
                disabled={shown !== 'pair-ready'}
                onClick={() => {
                  choose(choice);
                }}
              >
                {PRACTICE_LABELS[choice]}
                <kbd aria-hidden="true" className="label font-mono">
                  {KEY_HINT[choice]}
                </kbd>
              </Button>
            ))}
          </div>
          {shown === 'submitting' ? (
            <p role="status" className={`text-body ${secondary.text}`}>
              Sending your choice
            </p>
          ) : null}
        </>
      ) : null}

      {shown === 'reveal-shown' ? (
        <div data-testid={PRACTICE_LOCAL_IDS.reveal} role="status" className="flex flex-col gap-3">
          {side === null ? (
            <p className="text-body font-semibold">{PRACTICE_LABELS.unreadable}</p>
          ) : null}
          {pickedText !== null ? (
            <p data-testid={PRACTICE_LOCAL_IDS.picked} className="text-body font-semibold">
              {pickedText}
            </p>
          ) : null}
          <div>
            <Button
              type="button"
              data-testid="practice-next"
              className={strongFocus}
              onClick={goNext}
            >
              {PRACTICE_LABELS.next}
            </Button>
          </div>
        </div>
      ) : null}

      {shown === 'pair-ready' || shown === 'submitting' || shown === 'reveal-shown' ? (
        <>
          <p data-testid={PRACTICE_LOCAL_IDS.disclaimer} className={`text-body ${secondary.text}`}>
            {PRACTICE_NEVER_COUNTS_TEXT}
          </p>
          <p data-testid={PRACTICE_LOCAL_IDS.verdictRule} className={`text-small ${secondary.text}`}>
            {VERDICT_RULE_TEXT}
          </p>
        </>
      ) : null}

      {shown === 'error' && ballotError !== null ? (
        <ErrorPanel error={ballotError} {...(signedOut ? {} : { onRetry: retryBallot })} />
      ) : null}

      {signedOut ? (
        <div>
          <Link
            to="/judge"
            data-testid={PRACTICE_LOCAL_IDS.doorLink}
            className={`text-body underline ${strongFocus} focus-visible:outline-poppy`}
          >
            {PRACTICE_LABELS.door}
          </Link>
        </div>
      ) : null}
    </section>
  );
}
