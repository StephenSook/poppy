import { Button, textTokenPairClass } from '@poppy/ui';
import { Link, useNavigate, useRouter } from '@tanstack/react-router';
import { useEffect, useState, type FormEvent } from 'react';
import { JUDGE_DOOR_TEST_IDS } from '../../testids.ts';
import { ErrorPanel } from '../components/ErrorPanel.tsx';
import { useHeadingFocus } from '../hooks/useHeadingFocus.ts';
import { useRedeem } from '../hooks/useRedeem.ts';
import { readEntryParams } from '../lib/entryParams.ts';
import { HEADING_FOCUS_CLASS } from '../lib/focusClass.ts';
import { VERDICT_RULE_TEXT } from '../lib/verdictRule.ts';
import { storeRedeemedSession } from '../session.ts';

/**
 * Ids for this screen. `screen` and `submit` come from the shared contract; the rest are
 * screen-local and exempt from it.
 */
export const JUDGE_DOOR_LOCAL_IDS = {
  screen: JUDGE_DOOR_TEST_IDS[0],
  submit: JUDGE_DOOR_TEST_IDS[1],
  field: 'judge-door-code-field',
  noRound: 'judge-door-no-round',
  homeLink: 'judge-door-home-link',
  verdictRule: 'judge-door-verdict-rule',
} as const;

export const JUDGE_DOOR_NO_ROUND_TEXT = 'You are in. Choose a round on the home page.';

const body = textTokenPairClass('JudgeDoorScreen', 'ink', 'paper');

/**
 * Takes a judge invitation code and redeems it. A `code` in the address fills the field, is
 * removed from the address bar, and is never submitted until the judge presses the submit
 * control. The round comes from an optional `round` parameter.
 */
export function JudgeDoorScreen() {
  // The router's own searchStr is JSON-normalised ("0e0" becomes "0"), so read the raw
  // history location instead.
  const router = useRouter();
  const searchStr = router.history.location.search;
  const navigate = useNavigate();
  const redeem = useRedeem();
  const [entered, setEntered] = useState(false);
  const headingRef = useHeadingFocus(entered);

  // Read once, on the first render, so the values survive the address clean-up.
  const [entry] = useState(() => readEntryParams(searchStr));
  const [code, setCode] = useState(entry.code ?? '');

  useEffect(() => {
    if (entry.code !== null || entry.round !== null) {
      void navigate({ to: '/judge', search: {}, replace: true });
    }
  }, [entry, navigate]);

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (code === '' || redeem.isPending) return;
    redeem.mutate(code, {
      onSuccess: (response) => {
        // A judge token goes to the judge slot and a voter token to the voter slot. Neither
        // redemption clears the other session.
        storeRedeemedSession(response);
        if (entry.round === null) {
          setEntered(true);
        } else if (response.role === 'judge') {
          void navigate({ to: '/practice/$roundId', params: { roundId: entry.round } });
        } else {
          void navigate({ to: '/vote/$roundId', params: { roundId: entry.round } });
        }
      },
    });
  }

  return (
    <section
      data-testid={JUDGE_DOOR_LOCAL_IDS.screen}
      className={`flex flex-col gap-6 ${body.className}`}
    >
      <h1 ref={headingRef} tabIndex={-1} className={`heading text-h2 ${HEADING_FOCUS_CLASS}`}>
        Judge door
      </h1>

      {entered ? (
        <div data-testid={JUDGE_DOOR_LOCAL_IDS.noRound} className="flex flex-col gap-3">
          <p role="status" className="text-body">
            {JUDGE_DOOR_NO_ROUND_TEXT}
          </p>
          <div>
            <Button asChild>
              <Link to="/" data-testid={JUDGE_DOOR_LOCAL_IDS.homeLink}>
                Go to home
              </Link>
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="flex max-w-md flex-col gap-3">
          <label htmlFor="judge-door-code" className="text-body font-semibold">
            Invitation code
          </label>
          <input
            id="judge-door-code"
            data-testid={JUDGE_DOOR_LOCAL_IDS.field}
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
          <p data-testid={JUDGE_DOOR_LOCAL_IDS.verdictRule} className="text-small">
            {VERDICT_RULE_TEXT}
          </p>
          <div>
            <Button
              type="submit"
              data-testid={JUDGE_DOOR_LOCAL_IDS.submit}
              disabled={redeem.isPending}
            >
              Enter
            </Button>
          </div>
        </form>
      )}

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
