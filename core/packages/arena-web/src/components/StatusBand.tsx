import { textTokenPairClass } from '@poppy/ui';
import { useStatus } from '../hooks/useStatus.ts';
import { formatStatusLine } from '../lib/statusLine.ts';
import { ErrorPanel } from './ErrorPanel.tsx';

/** Test ids of the band. They keep the values Home used before the band moved to the root. */
export const STATUS_BAND_TEST_IDS = {
  band: 'home-band',
  status: 'home-status',
} as const;

/** Keeps a focused element from sitting behind the sticky band when the page scrolls to it. */
const SCROLL_PADDING_CSS = 'html{scroll-padding-top:5rem}';

const secondary = textTokenPairClass('StatusBand', 'ink-2', 'paper');

/**
 * The sticky band: the wordmark and the measured status line. It shows on every screen. A failed
 * status call shows an error panel with retry inside the band and leaves the rest of the page alone.
 */
export function StatusBand() {
  const status = useStatus();
  const statusLine = status.data === undefined ? null : formatStatusLine(status.data);
  return (
    <>
      <style>{SCROLL_PADDING_CSS}</style>
      <div
        data-testid={STATUS_BAND_TEST_IDS.band}
        className="sticky top-0 z-10 flex flex-wrap items-baseline gap-x-6 gap-y-1 border-b-[3px] border-ink bg-paper py-3"
      >
        <span className="heading text-body font-semibold lowercase">poppy</span>
        {status.isError ? (
          <ErrorPanel
            error={status.error as Parameters<typeof ErrorPanel>[0]['error']}
            onRetry={() => {
              void status.refetch();
            }}
          />
        ) : statusLine === null ? (
          <p role="status" className={`text-body ${secondary.text}`}>
            Loading
          </p>
        ) : (
          <p role="status" data-testid={STATUS_BAND_TEST_IDS.status} className={`text-body ${secondary.text}`}>
            <span className={status.data?.modelBudget.usedUsd === null ? '' : 'font-mono'}>{statusLine.spendText}</span>
            {' · '}
            <span className={status.data?.runsCompleted.count === null ? '' : 'font-mono'}>{statusLine.runsText}</span>
          </p>
        )}
      </div>
    </>
  );
}
