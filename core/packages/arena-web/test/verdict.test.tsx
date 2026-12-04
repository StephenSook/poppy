// @vitest-environment jsdom
import type { RatingVerdict } from '@poppy/engine/browser';
import { cleanup, fireEvent, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ERROR_PANEL_TEST_IDS,
  VERDICT_BLOCK_EXTRA_IDS,
  VERDICT_EMPTY_TEXT,
  VERDICT_LIGHTS_OUT,
  VERDICT_NOT_COMPLETE_TEXT,
  VERDICT_SCREEN_TEST_IDS as IDS,
  VERDICT_UNREADABLE_TEXT,
  isNotCompleteProblem,
  verdictAsOf,
} from '../src/index.ts';
import { capitalisedBrandPattern } from './fixtures/brandCase.ts';
import { buildProblem } from './fixtures/problems.ts';
import {
  FIXTURE_ROUND_ID,
  WAIT,
  jsonReply,
  listBody,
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

function byId(root: ParentNode, id: string): HTMLElement | null {
  return root.querySelector(`[data-testid="${id}"]`);
}

function sampleVerdict(): RatingVerdict {
  const [verdict] = fc.sample(verdictArb, { numRuns: 1, seed: 7 });
  if (verdict === undefined) throw new Error('no sample');
  return verdict;
}

describe('Verdict_Screen list', () => {
  it('shows the Lights out empty copy for an empty list', async () => {
    stubVerdictFetch(() => jsonReply(listBody([], null)));
    const { container } = renderVerdict('/verdicts');
    await waitFor(() => expect(byId(container, IDS.empty)).not.toBeNull(), WAIT);
    expect(container.textContent).toContain(VERDICT_LIGHTS_OUT);
    expect(container.textContent).toContain(VERDICT_EMPTY_TEXT);
    expect(byId(container, IDS.loadMore)).toBeNull();
  });

  it('shows every item and no Load more when nextCursor is null', async () => {
    stubVerdictFetch(() =>
      jsonReply(listBody([{ arenaId: 'a1', roundId: 'r1' }, { arenaId: 'a2', roundId: 'r2' }], null)),
    );
    const { container } = renderVerdict('/verdicts');
    await waitFor(() => expect(container.querySelectorAll(`[data-testid="${IDS.item}"]`)).toHaveLength(2), WAIT);
    expect(byId(container, IDS.loadMore)).toBeNull();
  });

  it('requests the next page with the cursor when Load more is clicked', async () => {
    const stub = stubVerdictFetch((url) =>
      url.searchParams.get('cursor') === 'next-1'
        ? jsonReply(listBody([{ arenaId: 'a2', roundId: 'r2' }], null))
        : jsonReply(listBody([{ arenaId: 'a1', roundId: 'r1' }], 'next-1')),
    );
    const { container } = renderVerdict('/verdicts');
    await waitFor(() => expect(byId(container, IDS.loadMore)).not.toBeNull(), WAIT);
    fireEvent.click(byId(container, IDS.loadMore) as HTMLElement);
    await waitFor(() => expect(container.querySelectorAll(`[data-testid="${IDS.item}"]`)).toHaveLength(2), WAIT);
    expect(stub).toHaveBeenCalledTimes(2);
    expect(byId(container, IDS.loadMore)).toBeNull();
  });

  it('shows the Error_Panel with retry when the list fails', async () => {
    stubVerdictFetch(() => problemReply(buildProblem('internal-error', 'req-list-err', {}), 500));
    const { container } = renderVerdict('/verdicts');
    await waitFor(() => expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).not.toBeNull(), WAIT);
    expect(byId(container, ERROR_PANEL_TEST_IDS.retry)).not.toBeNull();
  });
});

describe('Verdict_Screen detail', () => {
  it('renders a block per workflow and no as-of date', async () => {
    const verdict = sampleVerdict();
    stubVerdictFetch(() => jsonReply(verdictBody(verdict)));
    const { container } = renderVerdict(`/verdicts/${FIXTURE_ROUND_ID}`);
    await waitFor(
      () => expect(container.querySelectorAll('[data-testid="verdict-block"]')).toHaveLength(verdict.workflows.length),
      WAIT,
    );
    expect(byId(container, VERDICT_BLOCK_EXTRA_IDS.asOf)).toBeNull();
    expect(container.textContent).not.toMatch(capitalisedBrandPattern());
  });

  it('the as-of seam returns null today', () => {
    const verdict = sampleVerdict();
    expect(verdictAsOf(verdictBody(verdict) as Parameters<typeof verdictAsOf>[0])).toBeNull();
  });

  it('says the verdict could not be read when the text does not parse, with no loss wording', async () => {
    const verdict = sampleVerdict();
    const body = { ...(verdictBody(verdict) as object), ratingVerdictText: 'not a verdict' };
    stubVerdictFetch(() => jsonReply(body));
    const { container } = renderVerdict(`/verdicts/${FIXTURE_ROUND_ID}`);
    await waitFor(() => expect(byId(container, IDS.unreadable)).not.toBeNull(), WAIT);
    expect(container.textContent).toContain(VERDICT_UNREADABLE_TEXT);
    expect(container.textContent).not.toContain('Not listed');
  });

  it('with the seam stubbed to true, a 404 shows "not enough votes yet" and not Error_Panel', async () => {
    stubVerdictFetch(() => problemReply(buildProblem('not-found', 'req-nc-1', {}), 404));
    const { container } = renderVerdict(`/verdicts/${FIXTURE_ROUND_ID}`, { isNotComplete: () => true });
    await waitFor(() => expect(byId(container, IDS.notComplete)).not.toBeNull(), WAIT);
    expect(container.textContent).toContain(VERDICT_NOT_COMPLETE_TEXT);
    expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).toBeNull();
    expect(container.textContent).not.toContain('Not listed');
  });

  it('with the real seam, a 404 renders Error_Panel', async () => {
    expect(isNotCompleteProblem(buildProblem('not-found', 'req-nc-2', {}) as Parameters<typeof isNotCompleteProblem>[0])).toBe(false);
    stubVerdictFetch(() => problemReply(buildProblem('not-found', 'req-nc-2', {}), 404));
    const { container } = renderVerdict(`/verdicts/${FIXTURE_ROUND_ID}`);
    await waitFor(() => expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).not.toBeNull(), WAIT);
    expect(byId(container, IDS.notComplete)).toBeNull();
    expect(container.textContent).not.toContain(VERDICT_NOT_COMPLETE_TEXT);
  });
});
