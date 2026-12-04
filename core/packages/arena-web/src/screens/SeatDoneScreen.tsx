import {
  getGetV1RoundsRoundIdSeatRevealQueryKey,
  getV1RoundsRoundIdSeatReveal,
} from '@poppy/api-client';
import { textTokenPairClass } from '@poppy/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useRouterState } from '@tanstack/react-router';
import { ErrorPanel } from '../components/ErrorPanel.tsx';
import { unwrap } from '../lib/unwrap.ts';
import { authHeader, getSessionToken, sessionKeyTag } from '../session.ts';
import { useHeadingFocus } from '../hooks/useHeadingFocus.ts';
import { useRevealContext } from '../hooks/useRevealContext.ts';
import { HEADING_FOCUS_CLASS } from '../lib/focusClass.ts';
import { REVEAL_TEST_IDS, surfaceAttrs, transition } from '../../testids.ts';

export const SEAT_DONE_TEXT = 'Thank you. Your seat is done.';
export const REVEAL_PENDING_TEXT = 'pending';

const body = textTokenPairClass('SeatDoneScreen', 'ink', 'paper');

/**
 * Seat done. The reveal link is a real address for this round, so reloading keeps the reveal
 * open. The reveal view shows only what transition() yields.
 */
export function SeatDoneScreen({ roundId }: { readonly roundId: string }) {
  const headingRef = useHeadingFocus();
  const searchStr = useRouterState({ select: (state) => state.location.searchStr });
  const opened = new URLSearchParams(searchStr).get('reveal') === '1';
  // The voter session is part of the key, as a tag, never as the token. Each cached answer
  // carries the tag of the session that fetched it.
  const sessionTag = sessionKeyTag(getSessionToken());
  const reveal = useQuery({
    queryKey: [...getGetV1RoundsRoundIdSeatRevealQueryKey(roundId), { session: sessionTag }],
    queryFn: async ({ signal }) => ({
      sessionTag,
      body: unwrap(await getV1RoundsRoundIdSeatReveal(roundId, { signal, headers: authHeader() })),
    }),
    enabled: opened,
  });
  // Rows render only from an answer fetched for the session now in this tab.
  const revealData = reveal.data?.sessionTag === sessionTag ? reveal.data.body : undefined;
  const context = useRevealContext(revealData);
  const revealState = transition('seat-done', { type: 'OPEN_REVEAL_LINK', context });

  return (
    <section data-round-id={roundId} className={`flex flex-col gap-6 ${body.className}`}>
      <h1 ref={headingRef} tabIndex={-1} className={`heading text-h2 ${HEADING_FOCUS_CLASS}`}>
        {SEAT_DONE_TEXT}
      </h1>
      <p>
        <Link
          to="/seat-done/$roundId"
          params={{ roundId }}
          search={{ reveal: 1 }}
          data-testid={REVEAL_TEST_IDS[1]}
          className={`text-body underline ${HEADING_FOCUS_CLASS}`}
        >
          See the reveal
        </Link>
      </p>
      {opened && reveal.isError ? (
        <ErrorPanel
          error={reveal.error as Parameters<typeof ErrorPanel>[0]['error']}
          onRetry={() => {
            void reveal.refetch();
          }}
        />
      ) : null}
      {opened && !reveal.isError && (revealState === 'reveal-pending' || revealState === 'reveal-shown') ? (
        <div {...surfaceAttrs('reveal-view', revealState)} aria-live="polite">
          {revealState === 'reveal-pending' ? <p className="label">{REVEAL_PENDING_TEXT}</p> : null}
          {revealState === 'reveal-shown' && revealData?.available === true ? (
            <ul className="flex flex-col gap-2">
              {revealData.ballots.map((ballot, index) => (
                <li
                  key={`${ballot.pairId}-${String(index)}`}
                  data-testid="reveal-row"
                  className="flex gap-3 text-body"
                >
                  <span className="font-semibold">{ballot.choice}</span>
                  <span className="font-mono">{ballot.workflowOutputId}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
