import { textTokenPairClass } from '@poppy/ui';
import { Link, useRouterState } from '@tanstack/react-router';
import { useHeadingFocus } from '../hooks/useHeadingFocus.ts';
import { useRevealContext } from '../hooks/useRevealContext.ts';
import { REVEAL_TEST_IDS, surfaceAttrs, transition } from '../../testids.ts';

export const SEAT_DONE_TEXT = 'Thank you. Your seat is done.';
export const REVEAL_PENDING_TEXT = 'pending';

const body = textTokenPairClass('SeatDoneScreen', 'ink', 'paper');
const focusClass = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-poppy';

/**
 * Seat done. The reveal link is a real address for this round, so reloading keeps the reveal
 * open. The reveal view shows only what transition() yields.
 */
export function SeatDoneScreen({ roundId }: { readonly roundId: string }) {
  const headingRef = useHeadingFocus();
  const searchStr = useRouterState({ select: (state) => state.location.searchStr });
  const context = useRevealContext();
  const opened = new URLSearchParams(searchStr).get('reveal') === '1';
  const revealState = transition('seat-done', { type: 'OPEN_REVEAL_LINK', context });

  return (
    <section data-round-id={roundId} className={`flex flex-col gap-6 ${body.className}`}>
      <h1 ref={headingRef} tabIndex={-1} className="heading text-h2">
        {SEAT_DONE_TEXT}
      </h1>
      <p>
        <Link
          to="/seat-done/$roundId"
          params={{ roundId }}
          search={{ reveal: 1 }}
          data-testid={REVEAL_TEST_IDS[1]}
          className={`text-body underline ${focusClass}`}
        >
          See the reveal
        </Link>
      </p>
      {opened && (revealState === 'reveal-pending' || revealState === 'reveal-shown') ? (
        <div {...surfaceAttrs('reveal-view', revealState)}>
          {revealState === 'reveal-pending' ? <p className="label">{REVEAL_PENDING_TEXT}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
