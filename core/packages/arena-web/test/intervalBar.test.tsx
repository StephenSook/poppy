// @vitest-environment jsdom
// ui-polish task 5: the interval bar on the verdict detail. Properties 5 and 6.
import type { RatingVerdict, WinShare } from '@poppy/engine/browser';
import { cleanup, render, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  INTERVAL_BAR_TEST_IDS as BAR,
  IntervalBar,
  VERDICT_BLOCK_EXTRA_IDS,
  VerdictBlock,
  formatShare,
  shareToPercent,
} from '../src/index.ts';
import { buildProblem } from './fixtures/problems.ts';
import {
  FIXTURE_ROUND_ID,
  WAIT,
  jsonReply,
  problemReply,
  renderVerdict,
  stubVerdictFetch,
  verdictArb,
  verdictBody,
} from './fixtures/renderVerdict.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const shareArb: fc.Arbitrary<WinShare> = fc
  .record({ denominator: fc.integer({ min: 1, max: 5000 }), flag: fc.constantFrom('none', 'upper', 'lower') })
  .chain(({ denominator, flag }) =>
    fc.integer({ min: 0, max: denominator }).map((numerator) => ({ numerator, denominator, flag })),
  );

function sampleVerdict(): RatingVerdict {
  const [verdict] = fc.sample(verdictArb, { numRuns: 1, seed: 7 });
  if (verdict === undefined) throw new Error('no sample');
  return verdict;
}

describe('IntervalBar', () => {
  it('Feature: ui-polish, Property 5: shareToPercent is total and bounded', () => {
    fc.assert(
      fc.property(shareArb, (share) => {
        const pct = shareToPercent(share);
        expect(Number.isFinite(pct)).toBe(true);
        expect(pct).toBeGreaterThanOrEqual(0);
        expect(pct).toBeLessThanOrEqual(100);
        expect(pct).toBe((share.numerator / share.denominator) * 100);
      }),
      { numRuns: 200 },
    );
  });

  it('Feature: ui-polish, Property 6: equal triples render identical markup across two renders', () => {
    fc.assert(
      fc.property(shareArb, shareArb, shareArb, fc.boolean(), (point, lower, upper, reducedMotion) => {
        const props = { point, lower, upper, reducedMotion };
        const first = render(createElement(IntervalBar, props));
        const firstHtml = first.container.innerHTML;
        const firstKey = first.container.querySelector('[data-share-key]')?.getAttribute('data-share-key');
        first.unmount();
        const second = render(createElement(IntervalBar, { ...props }));
        expect(second.container.innerHTML).toBe(firstHtml);
        expect(second.container.querySelector('[data-share-key]')?.getAttribute('data-share-key')).toBe(firstKey);
        expect(firstKey).toBe(`${String(point.numerator)}/${String(point.denominator)}`);
        second.unmount();
      }),
      { numRuns: 100 },
    );
  });

  it('is role="img" with a name built from the same fractions, and prints the point as text', () => {
    const point = { numerator: 3, denominator: 8, flag: 'none' } as const;
    const lower = { numerator: 1, denominator: 8, flag: 'none' } as const;
    const upper = { numerator: 5, denominator: 8, flag: 'none' } as const;
    const { getByTestId } = render(createElement(IntervalBar, { point, lower, upper, reducedMotion: false }));
    const bar = getByTestId(BAR.bar);
    expect(bar.getAttribute('role')).toBe('img');
    expect(bar.getAttribute('aria-label')).toBe('Win share 3/8, interval 1/8 to 5/8');
    expect(getByTestId(BAR.caption).textContent).toBe('win share 3/8');
    expect(getByTestId(BAR.point).style.left).toBe('37.5%');
  });

  it('omits the transition entirely under reduced motion and keeps it otherwise', () => {
    const s = { numerator: 1, denominator: 2, flag: 'none' } as const;
    const reduced = render(createElement(IntervalBar, { point: s, lower: s, upper: s, reducedMotion: true }));
    const reducedRange = reduced.getByTestId(BAR.range);
    expect(reducedRange.style.transition).toBe('');
    expect(reducedRange.style.transform).toBe('scaleX(1)');
    cleanup();
    const normal = render(createElement(IntervalBar, { point: s, lower: s, upper: s, reducedMotion: false }));
    expect(normal.getByTestId(BAR.range).style.transition).toContain('transform');
  });
});

describe('VerdictBlock with the bar', () => {
  it('renders the bar beside the existing text and no as-of line', () => {
    const verdict = sampleVerdict();
    const entry = verdict.workflows[0];
    if (entry === undefined) throw new Error('no workflow');
    const { getByTestId, queryByTestId } = render(createElement(VerdictBlock, { entry, plan: verdict.plan }));
    expect(getByTestId(BAR.bar).getAttribute('aria-label')).toContain(formatShare(entry.point));
    expect(getByTestId(VERDICT_BLOCK_EXTRA_IDS.interval).textContent).toBe(
      `${formatShare(entry.lower)} to ${formatShare(entry.upper)}`,
    );
    expect(getByTestId('verdict-label')).not.toBeNull();
    expect(getByTestId(VERDICT_BLOCK_EXTRA_IDS.n)).not.toBeNull();
    expect(queryByTestId(VERDICT_BLOCK_EXTRA_IDS.asOf)).toBeNull();
  });

  it('renders one bar per workflow on the detail screen', async () => {
    const verdict = sampleVerdict();
    stubVerdictFetch(() => jsonReply(verdictBody(verdict)));
    const { container } = renderVerdict(`/verdicts/${FIXTURE_ROUND_ID}`);
    await waitFor(
      () => expect(container.querySelectorAll(`[data-testid="${BAR.bar}"]`)).toHaveLength(verdict.workflows.length),
      WAIT,
    );
  });

  it('renders no bar on the not-complete path', async () => {
    stubVerdictFetch(() => problemReply(buildProblem('not-found', 'req-ib-1', {}), 404));
    const { container } = renderVerdict(`/verdicts/${FIXTURE_ROUND_ID}`, { isNotComplete: () => true });
    await waitFor(() => expect(container.querySelector('[data-testid="verdict-not-complete"]')).not.toBeNull(), WAIT);
    expect(container.querySelector(`[data-testid="${BAR.bar}"]`)).toBeNull();
  });
});
