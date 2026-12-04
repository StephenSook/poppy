import type { RatingWorkflowEntry, RoundPlan, WinShare } from '@poppy/engine/browser';
import { textTokenPairClass } from '@poppy/ui';
import { prefersReducedMotion } from '../lib/reducedMotion.ts';
import { IntervalBar } from './IntervalBar.tsx';

export const VERDICT_LISTED_TEXT = 'Listed';
export const VERDICT_NOT_LISTED_TEXT = 'Not listed';

/** Test ids that are not in the Testid_Contract. The contract's own three ids come from testids.ts. */
export const VERDICT_BLOCK_EXTRA_IDS = {
  workflow: 'verdict-workflow',
  interval: 'verdict-interval',
  n: 'verdict-n',
  asOf: 'verdict-as-of',
} as const;

const secondary = textTokenPairClass('VerdictBlock', 'ink-2', 'paper');
const body = textTokenPairClass('VerdictBlock', 'ink', 'paper');

/**
 * Number of counted ballots behind each share. It is the one denominator 2 x b x T that the
 * engine's writer rules put on every share, taken from the plan with no other input.
 */
export function countedBallotsN(plan: RoundPlan): number {
  return 2 * plan.countedBallotsPerTaskPerWorkflow * plan.tasksPerWorkflow;
}

/** A share exactly as parsed: numerator over denominator. No rounding is added. */
export function formatShare(share: WinShare): string {
  return `${String(share.numerator)}/${String(share.denominator)}`;
}

function ListedIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

function NotListedIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="m15 9-6 6" />
      <path d="m9 9 6 6" />
    </svg>
  );
}

export interface VerdictBlockProps {
  readonly entry: RatingWorkflowEntry;
  readonly plan: RoundPlan;
  /** Display text for the as-of date, or null when the contract has none. */
  readonly asOf?: string | null;
}

/** One workflow's verdict: a text label plus an icon, the interval, and n. Never color alone. */
export function VerdictBlock({ entry, plan, asOf = null }: VerdictBlockProps) {
  return (
    <article
      data-testid="verdict-block"
      data-listed={entry.listed ? 'true' : 'false'}
      className={`flex flex-col gap-2 border border-hairline p-4 ${body.className}`}
    >
      <p data-testid={VERDICT_BLOCK_EXTRA_IDS.workflow} className={`label font-mono ${secondary.text}`}>
        {entry.workflowId}
      </p>
      <p aria-live="polite" className="flex items-center gap-2 text-body font-semibold">
        <span data-testid="verdict-icon" aria-hidden="true">
          {entry.listed ? <ListedIcon /> : <NotListedIcon />}
        </span>
        <span data-testid="verdict-label">{entry.listed ? VERDICT_LISTED_TEXT : VERDICT_NOT_LISTED_TEXT}</span>
      </p>
      <p data-testid={VERDICT_BLOCK_EXTRA_IDS.interval} className="font-mono text-body">
        {`${formatShare(entry.lower)} to ${formatShare(entry.upper)}`}
      </p>
      <IntervalBar point={entry.point} lower={entry.lower} upper={entry.upper} reducedMotion={prefersReducedMotion()} />
      <p className={`text-small ${secondary.text}`}>
        n <span data-testid={VERDICT_BLOCK_EXTRA_IDS.n} className="font-mono">{String(countedBallotsN(plan))}</span>
      </p>
      {asOf === null ? null : (
        <p data-testid={VERDICT_BLOCK_EXTRA_IDS.asOf} className={`font-mono text-small ${secondary.text}`}>
          {asOf}
        </p>
      )}
    </article>
  );
}
