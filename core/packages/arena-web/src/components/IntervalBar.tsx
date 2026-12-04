import type { WinShare } from '@poppy/engine/browser';
import { textTokenPairClass } from '@poppy/ui';
import { useEffect, useState } from 'react';

export const INTERVAL_BAR_TEST_IDS = {
  bar: 'interval-bar',
  range: 'interval-bar-range',
  point: 'interval-bar-point',
  caption: 'interval-bar-caption',
} as const;

const secondary = textTokenPairClass('IntervalBar', 'ink-3', 'paper');

/** A share as a percent of the 0..100 track, clamped. A zero or non-finite denominator maps to 0. */
export function shareToPercent(share: WinShare): number {
  const { numerator, denominator } = share;
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return 0;
  const percent = (numerator / denominator) * 100;
  return Math.min(100, Math.max(0, percent));
}

function fraction(share: WinShare): string {
  return `${String(share.numerator)}/${String(share.denominator)}`;
}

export interface IntervalBarProps {
  readonly point: WinShare;
  readonly lower: WinShare;
  readonly upper: WinShare;
  readonly reducedMotion: boolean;
}

/**
 * The workflow's win share as a point marker and a lower..upper range on a 0..100 track.
 * The bar is role="img" with an accessible name built from the same fractions that are printed
 * as a visible caption below it, so the numbers are never carried by the bar alone.
 * The range draws once on mount (transform only); with reducedMotion it renders drawn and carries
 * no transition at all.
 */
export function IntervalBar({ point, lower, upper, reducedMotion }: IntervalBarProps) {
  const [drawn, setDrawn] = useState(reducedMotion);
  useEffect(() => {
    setDrawn(true);
  }, []);

  const lowerPct = shareToPercent(lower);
  const upperPct = shareToPercent(upper);
  const pointPct = shareToPercent(point);
  const widthPct = Math.max(0, upperPct - lowerPct);
  const shareKey = `${String(point.numerator)}/${String(point.denominator)}`;
  const name = `Win share ${fraction(point)}, interval ${fraction(lower)} to ${fraction(upper)}`;

  return (
    <div className="flex flex-col gap-1" data-share-key={shareKey}>
      <div
        data-testid={INTERVAL_BAR_TEST_IDS.bar}
        role="img"
        aria-label={name}
        className="relative h-4 w-full bg-hairline"
      >
        <span
          data-testid={INTERVAL_BAR_TEST_IDS.range}
          aria-hidden="true"
          className="absolute top-1 h-2 origin-left bg-ink-2"
          style={{
            left: `${String(lowerPct)}%`,
            width: `${String(widthPct)}%`,
            transform: drawn ? 'scaleX(1)' : 'scaleX(0)',
            ...(reducedMotion ? {} : { transition: 'transform var(--duration-base) var(--ease-out)' }),
          }}
        />
        <span
          data-testid={INTERVAL_BAR_TEST_IDS.point}
          aria-hidden="true"
          className="absolute top-0 h-4 w-0.5 bg-ink"
          style={{ left: `${String(pointPct)}%` }}
        />
      </div>
      <p data-testid={INTERVAL_BAR_TEST_IDS.caption} className={`font-mono text-small ${secondary.text}`}>
        {`win share ${fraction(point)}`}
      </p>
    </div>
  );
}
