import { Button, textTokenPairClass } from '@poppy/ui';
import { Link, useNavigate, useRouter } from '@tanstack/react-router';
import { useEffect, useState, type FormEvent } from 'react';
import { ErrorPanel } from '../components/ErrorPanel.tsx';
import { GhostMark } from '../components/GhostMark.tsx';
import { useHeadingFocus } from '../hooks/useHeadingFocus.ts';
import { useRedeem } from '../hooks/useRedeem.ts';
import { readEntryParams } from '../lib/entryParams.ts';
import { HEADING_FOCUS_CLASS } from '../lib/focusClass.ts';
import { getJudgeSessionToken, getSessionToken, storeRedeemedSession } from '../session.ts';

export const JOIN_TEST_IDS = {
  screen: 'join-screen',
  halloween: 'join-trick-or-treat',
  field: 'join-code-field',
  submit: 'join-submit',
  noRound: 'join-no-round',
  homeLink: 'join-home-link',
  continueLink: 'join-continue-link',
  ghost: 'join-ghost',
} as const;

export const JOIN_HALLOWEEN_TEXT = 'Trick or treat?';
export const JOIN_NO_ROUND_TEXT = 'You are in. Choose a round on the home page to start voting.';

const body = textTokenPairClass('JoinScreen', 'ink', 'paper');
const secondary = textTokenPairClass('JoinScreen', 'ink-2', 'paper');

/**
 * Takes an invitation code and redeems it. A `code` in the address fills the field, is removed
 * from the address bar, and is never submitted without the voter pressing the submit control.
 * The round to vote in comes from an optional `round` parameter, because the redeem response
 * carries none.
 */
export function JoinScreen() {
  // The router's own searchStr is already JSON-normalised ("0e0" becomes "0"), so read the
  // history's raw location instead. In the browser that is window.location.search.
  const router = useRouter();
  const searchStr = router.history.location.search;
  const navigate = useNavigate();
  const redeem = useRedeem();
  const [joined, setJoined] = useState(false);
  // Focus the heading on mount and again when the screen swaps the form for the joined message.
  const headingRef = useHeadingFocus(joined);

  // Read once, on the first render, so the field is filled before the address is cleaned.
  const [entry] = useState(() => readEntryParams(searchStr));
  const [code, setCode] = useState(entry.code ?? '');
  // A stored voter session means a used code may answer 404, so offer a way on.
  const [hasVoterSession] = useState(() => getSessionToken() !== null);

  // Strip the parameters once after mount. The state above already kept their values.
  useEffect(() => {
    if (entry.code !== null || entry.round !== null) {
      void navigate({ to: '/join', search: {}, replace: true });
    }
  }, [entry, navigate]);

  // A link with a code always shows the form, so a new code wins over any stored session. Only a
  // link with a round and no code resumes a stored session: the voter session first, then the
  // judge session.
  useEffect(() => {
    if (entry.code !== null || entry.round === null) return;
    if (getSessionToken() !== null) {
      void navigate({ to: '/vote/$roundId', params: { roundId: entry.round } });
    } else if (getJudgeSessionToken() !== null) {
      void navigate({ to: '/practice/$roundId', params: { roundId: entry.round } });
    }
  }, [entry, navigate]);

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (code === '' || redeem.isPending) return;
    redeem.mutate(code, {
      onSuccess: (response) => {
        storeRedeemedSession(response);
        if (entry.round === null) {
          setJoined(true);
        } else if (response.role === 'judge') {
          void navigate({ to: '/practice/$roundId', params: { roundId: entry.round } });
        } else {
          void navigate({ to: '/vote/$roundId', params: { roundId: entry.round } });
        }
      },
    });
  }

  return (
    <section data-testid={JOIN_TEST_IDS.screen} className={`flex flex-col gap-6 ${body.className}`}>
      <h1 ref={headingRef} tabIndex={-1} className={`heading text-h2 ${HEADING_FOCUS_CLASS}`}>
        Join a round
      </h1>

      {joined ? (
        <div data-testid={JOIN_TEST_IDS.noRound} className="flex flex-col gap-3">
          <p role="status" className="text-body">
            {JOIN_NO_ROUND_TEXT}
          </p>
          <div>
            <Button asChild>
              <Link to="/" data-testid={JOIN_TEST_IDS.homeLink}>
                Go to home
              </Link>
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="flex max-w-md flex-col gap-3">
          <div className="flex items-center gap-2">
            <p data-testid={JOIN_TEST_IDS.halloween} className={`label ${secondary.text}`}>
              {JOIN_HALLOWEEN_TEXT}
            </p>
            <GhostMark testId={JOIN_TEST_IDS.ghost} width={20} height={24} />
          </div>
          <label htmlFor="join-code" className="text-body font-semibold">
            Invitation code
          </label>
          <input
            id="join-code"
            data-testid={JOIN_TEST_IDS.field}
            name="invitationCode"
            type="text"
            value={code}
            onChange={(event) => {
              setCode(event.target.value);
            }}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            required
            className={`rounded-control border border-hairline bg-paper px-3 py-2 font-mono text-body text-ink ${HEADING_FOCUS_CLASS}`}
          />
          <div>
            <Button type="submit" data-testid={JOIN_TEST_IDS.submit} disabled={redeem.isPending}>
              Join
            </Button>
          </div>
        </form>
      )}

      {hasVoterSession && !joined ? (
        <p className="text-body">
          {entry.round === null ? (
            <Link to="/" data-testid={JOIN_TEST_IDS.continueLink} className="underline">
              Continue voting
            </Link>
          ) : (
            <Link
              to="/vote/$roundId"
              params={{ roundId: entry.round }}
              data-testid={JOIN_TEST_IDS.continueLink}
              className="underline"
            >
              Continue voting
            </Link>
          )}
        </p>
      ) : null}

      {redeem.isError ? (
        <ErrorPanel
          error={redeem.error as Parameters<typeof ErrorPanel>[0]['error']}
          onRetry={() => {
            redeem.reset();
          }}
        />
      ) : null}
    </section>
  );
}
