import { ApiProblemError, type ApiNonProblemError } from '@poppy/api-client';
import { Button, textTokenPairClass } from '@poppy/ui';
import { Link, useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  VOTE_SCREEN_STATES,
  surfaceAttrs,
  transition,
  type ArenaEvent,
  type ArenaState,
  type SeatProgressTestId,
  type VoteScreenState,
} from '../../testids.ts';
import type { ArenaConfig } from '../arenaConfig.ts';
import { ErrorPanel } from '../components/ErrorPanel.tsx';
import { OutputPane, OutputPaneGroup } from '../components/OutputPane.tsx';
import { useBallot, useSeatProgress, type BallotInput } from '../hooks/useBallot.ts';
import { useChoiceKeys } from '../hooks/useChoiceKeys.ts';
import { useHeadingFocus } from '../hooks/useHeadingFocus.ts';
import { useNextPair, useSeat } from '../hooks/useSeat.ts';
import { HEADING_FOCUS_CLASS } from '../lib/focusClass.ts';
import { createClaimKey } from '../lib/idempotency.ts';
import type { Choice } from '../lib/keys.ts';
import { clearSessionToken } from '../session.ts';

/** Visible labels. A side is always named in text, never shown by color alone. */
export const VOTE_LABELS = {
  left: 'Left',
  right: 'Right',
  tie: 'Tie',
  next: 'Next pair',
  finish: 'Finish',
  join: 'Enter your invite code',
} as const;

const SEAT_PROGRESS_ID: SeatProgressTestId = 'seat-progress';
const SEAT_PROGRESS_COUNT_ID: SeatProgressTestId = 'seat-progress-count';

const body = textTokenPairClass('VoteScreen', 'ink', 'paper');
const secondary = textTokenPairClass('VoteScreen', 'ink-2', 'paper');
const strongFocus = 'focus-visible:outline-4 focus-visible:outline-offset-2';

type ClientError = ApiProblemError | ApiNonProblemError;

/** The one pair on screen. Only the outputs, the pair id and the ballot token are kept. */
interface HeldPair {
  readonly pairId: string;
  readonly ballotToken: string;
  readonly leftOutput: string;
  readonly rightOutput: string;
}

function isUnauthorized(error: ClientError): boolean {
  return error instanceof ApiProblemError && error.status === 401;
}

/** Narrows transition()'s output to the vote list. The events this screen sends never leave it. */
function asVoteState(state: ArenaState): VoteScreenState {
  if (!(VOTE_SCREEN_STATES as readonly string[]).includes(state)) {
    throw new RangeError(`Vote_Screen reached a state outside its list: ${state}`);
  }
  return state as VoteScreenState;
}

/** The screen's state. Every change goes through transition(); nothing else sets it. */
function useArenaState(initial: VoteScreenState) {
  const ref = useRef<VoteScreenState>(initial);
  const [state, setState] = useState<VoteScreenState>(initial);
  const dispatch = useCallback((event: ArenaEvent): VoteScreenState => {
    const next = asVoteState(transition(ref.current, event));
    ref.current = next;
    setState(next);
    return next;
  }, []);
  return { state, ref, dispatch };
}

/**
 * Shows one blind pair and records one ballot at a time. It claims the seat once per mount with
 * one Idempotency-Key, reused for every retry of that claim, then asks for the next pair.
 */
export function VoteScreen({ roundId, config }: { readonly roundId: string; readonly config: ArenaConfig }) {
  const navigate = useNavigate();
  const { state, ref, dispatch } = useArenaState('loading');
  // Focus the heading on mount and on every state change that swaps what is on screen. Sending a
  // choice only disables the buttons, so it keeps the pair-ready key and does not move focus.
  const headingRef = useHeadingFocus(state === 'submitting' ? 'pair-ready' : state);

  const [claimKey] = useState(createClaimKey);
  // mutate is stable for the life of the mutation observer.
  const claimSeat = useSeat().mutate;
  const [claimed, setClaimed] = useState(false);
  const [claimError, setClaimError] = useState<ClientError | null>(null);

  const nextPair = useNextPair(roundId, { enabled: claimed });
  const consumedAt = useRef(0);
  const [pair, setPair] = useState<HeldPair | null>(null);

  const submitBallot = useBallot().mutate;
  const lastBallot = useRef<BallotInput | null>(null);
  const [ballotError, setBallotError] = useState<ClientError | null>(null);
  const [recordedAt, setRecordedAt] = useState(0);
  const progress = useSeatProgress(roundId, { enabled: state === 'recorded' });

  const [signedOut, setSignedOut] = useState(false);
  const signOut = useCallback((error: ClientError): boolean => {
    if (!isUnauthorized(error)) return false;
    clearSessionToken();
    setSignedOut(true);
    return true;
  }, []);

  const claim = useCallback(() => {
    setClaimError(null);
    claimSeat(
      { roundId, idempotencyKey: claimKey() },
      {
        onSuccess: () => {
          setClaimed(true);
        },
        onError: (error) => {
          dispatch({ type: 'ERROR' });
          signOut(error as ClientError);
          setClaimError(error as ClientError);
        },
      },
    );
  }, [claimSeat, roundId, claimKey, dispatch, signOut]);

  // Claim once per mount.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    claim();
  }, [claim]);

  // Consume each fresh next-pair answer once, while loading.
  useEffect(() => {
    if (ref.current !== 'loading' || !nextPair.isSuccess || nextPair.isFetching) return;
    if (nextPair.dataUpdatedAt <= consumedAt.current) return;
    consumedAt.current = nextPair.dataUpdatedAt;
    const data = nextPair.data;
    if (data.status === 'pair') {
      setPair({
        pairId: data.pair.pairId,
        ballotToken: data.ballotToken,
        leftOutput: data.pair.leftOutput,
        rightOutput: data.pair.rightOutput,
      });
      dispatch({ type: 'PAIR_READY' });
    } else if (dispatch({ type: 'SEAT_DONE' }) === 'seat-done') {
      void navigate({ to: '/seat-done/$roundId', params: { roundId } });
    }
  }, [nextPair.isSuccess, nextPair.isFetching, nextPair.dataUpdatedAt, nextPair.data, ref, dispatch, navigate, roundId]);

  const nextPairError = nextPair.isError ? (nextPair.error as ClientError) : null;
  useEffect(() => {
    if (nextPairError !== null) {
      dispatch({ type: 'ERROR' });
      signOut(nextPairError);
    }
  }, [nextPairError, dispatch, signOut]);

  const send = useCallback(
    (input: BallotInput) => {
      setBallotError(null);
      submitBallot(
        { roundId, ballot: input },
        {
          onSuccess: (response) => {
            if (response.recorded) {
              setRecordedAt(Date.now());
              dispatch({ type: 'RECORDED' });
            }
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
    if (dispatch({ type: 'NEXT_PAIR', voterKind: 'counted' }) !== 'loading') return;
    setPair(null);
    lastBallot.current = null;
    void nextPair.refetch();
  }, [dispatch, nextPair]);

  const loadError = claimError ?? nextPairError;
  const progressReady =
    state === 'recorded' && progress.isSuccess && !progress.isFetching && progress.dataUpdatedAt >= recordedAt;
  const isLast = progressReady && progress.data.seat.castCount === progress.data.seat.ballotCount;

  /** The last ballot of the seat is in: leave for the seat-done screen. */
  const finish = useCallback(() => {
    if (dispatch({ type: 'SEAT_DONE' }) === 'seat-done') {
      void navigate({ to: '/seat-done/$roundId', params: { roundId } });
    }
  }, [dispatch, navigate, roundId]);

  return (
    <section {...surfaceAttrs('vote-screen', state)} className={`flex flex-col gap-6 ${body.className}`}>
      <h1 ref={headingRef} tabIndex={-1} className={`heading text-h2 ${HEADING_FOCUS_CLASS}`}>
        Pick the better one
      </h1>

      {state === 'loading' && loadError === null ? (
        <p role="status" className={`text-body ${secondary.text}`}>
          Loading
        </p>
      ) : null}

      {state === 'loading' && loadError !== null ? (
        <ErrorPanel
          error={loadError}
          {...(signedOut
            ? {}
            : {
                onRetry: () => {
                  if (claimError !== null) claim();
                  else void nextPair.refetch();
                },
              })}
        />
      ) : null}

      {pair !== null && (state === 'pair-ready' || state === 'submitting') ? (
        <>
          <OutputPaneGroup>
            <OutputPane kind={config.outputKind} output={pair.leftOutput} testId="vote-option-a" label={VOTE_LABELS.left} />
            <OutputPane kind={config.outputKind} output={pair.rightOutput} testId="vote-option-b" label={VOTE_LABELS.right} />
          </OutputPaneGroup>
          <div role="group" aria-label="Your choice" className="flex flex-wrap gap-3">
            {(['left', 'right', 'tie'] as const).map((choice, index) => (
              <Button
                key={choice}
                type="button"
                variant="secondary"
                className={strongFocus}
                disabled={state !== 'pair-ready'}
                aria-keyshortcuts={index === 0 ? '1' : index === 1 ? '2' : 't'}
                onClick={() => {
                  choose(choice);
                }}
              >
                {VOTE_LABELS[choice]}
                <kbd aria-hidden="true" className="label font-mono">
                  {index === 0 ? '1' : index === 1 ? '2' : 'T'}
                </kbd>
              </Button>
            ))}
          </div>
          {state === 'submitting' ? (
            <p role="status" className={`text-body ${secondary.text}`}>
              Sending your choice
            </p>
          ) : null}
        </>
      ) : null}

      {state === 'recorded' ? (
        <div className="flex flex-col gap-3">
          <p className="text-body">Your choice is recorded.</p>
          <p data-testid={SEAT_PROGRESS_ID} aria-live="polite" className={`text-body ${secondary.text}`}>
            {progressReady ? (
              <span data-testid={SEAT_PROGRESS_COUNT_ID} className="font-mono">
                {`${String(progress.data.seat.castCount)} of ${String(progress.data.seat.ballotCount)}`}
              </span>
            ) : null}
          </p>
          {progress.isError ? (
            <ErrorPanel
              error={progress.error as ClientError}
              onRetry={() => {
                void progress.refetch();
              }}
            />
          ) : null}
          <div>
            {isLast ? (
              <Button type="button" onClick={finish}>
                {VOTE_LABELS.finish}
              </Button>
            ) : (
              <Button type="button" onClick={goNext}>
                {VOTE_LABELS.next}
              </Button>
            )}
          </div>
        </div>
      ) : null}

      {state === 'error' && ballotError !== null ? (
        <ErrorPanel error={ballotError} {...(signedOut ? {} : { onRetry: retryBallot })} />
      ) : null}

      {signedOut ? (
        <div>
          <Link to="/join" className={`text-body underline ${strongFocus} focus-visible:outline-poppy`}>
            {VOTE_LABELS.join}
          </Link>
        </div>
      ) : null}
    </section>
  );
}
