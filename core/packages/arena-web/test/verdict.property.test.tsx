// @vitest-environment jsdom
import { cleanup, fireEvent, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ERROR_PANEL_TEST_IDS,
  VERDICT_BLOCK_EXTRA_IDS,
  VERDICT_BLOCK_TEST_IDS,
  VERDICT_LISTED_TEXT,
  VERDICT_NOT_COMPLETE_TEXT,
  VERDICT_NOT_LISTED_TEXT,
  VERDICT_SCREEN_TEST_IDS as IDS,
  countedBallotsN,
  formatShare,
} from '../src/index.ts';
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

const PROPERTY_TIMEOUT = 300_000;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function byId(root: ParentNode, id: string): HTMLElement | null {
  return root.querySelector(`[data-testid="${id}"]`);
}

function allById(root: ParentNode, id: string): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
}

const [BLOCK_ID, LABEL_ID, ICON_ID] = VERDICT_BLOCK_TEST_IDS;

describe('Feature: vote-ui, Property 18: Verdict list pagination follows nextCursor exactly when present', () => {
  // **Validates: Requirements 6.1, 6.2**
  const pagesArb = fc
    .array(fc.integer({ min: 0, max: 3 }), { minLength: 1, maxLength: 3 })
    .map((sizes) => {
      let counter = 0;
      return sizes.map((size, pageIndex) => ({
        items: Array.from({ length: size }, () => {
          counter += 1;
          return { arenaId: `arena-${String(counter)}`, roundId: `round-${String(counter)}` };
        }),
        nextCursor: pageIndex < sizes.length - 1 ? `cursor-${String(pageIndex + 1)}` : null,
      }));
    });

  it(
    'Feature: vote-ui, Property 18: Load more shows exactly when nextCursor is not null and requests that cursor',
    async () => {
      await fc.assert(
        fc.asyncProperty(pagesArb, async (pages) => {
          const requestedCursors: (string | null)[] = [];
          stubVerdictFetch((url) => {
            const cursor = url.searchParams.get('cursor');
            requestedCursors.push(cursor);
            const index = cursor === null ? 0 : Number(cursor.replace('cursor-', ''));
            const page = pages[index];
            if (page === undefined) throw new Error('unexpected cursor');
            return jsonReply(listBody(page.items, page.nextCursor));
          });
          const { container } = renderVerdict('/verdicts');
          try {
            for (const [index, page] of pages.entries()) {
              await waitFor(() => {
                expect(requestedCursors).toHaveLength(index + 1);
                expect(byId(container, IDS.loadMore) !== null).toBe(page.nextCursor !== null);
              }, WAIT);
              expect(requestedCursors[index]).toBe(index === 0 ? null : `cursor-${String(index)}`);
              if (page.nextCursor !== null) {
                fireEvent.click(byId(container, IDS.loadMore) as HTMLElement);
              }
            }
            const expected = pages.flatMap((p) => p.items);
            await waitFor(() => {
              expect(allById(container, IDS.item)).toHaveLength(expected.length);
            }, WAIT);
            allById(container, IDS.item).forEach((el, i) => {
              expect(el.textContent).toContain(expected[i]?.arenaId);
              expect(el.textContent).toContain(expected[i]?.roundId);
            });
            expect(byId(container, IDS.loadMore)).toBeNull();
            expect(requestedCursors).toHaveLength(pages.length);
          } finally {
            cleanup();
            vi.unstubAllGlobals();
          }
        }),
        { numRuns: 100 },
      );
    },
    PROPERTY_TIMEOUT,
  );
});

describe('Feature: vote-ui, Property 19: Verdict block surfaces exactly the parsed verdict\'s fields', () => {
  // **Validates: Requirements 6.3, 6.4**
  it(
    'Feature: vote-ui, Property 19: one block per workflow with its label, icon, interval and n, and no as-of date',
    async () => {
      await fc.assert(
        fc.asyncProperty(verdictArb, async (verdict) => {
          stubVerdictFetch(() => jsonReply(verdictBody(verdict)));
          const { container } = renderVerdict(`/verdicts/${FIXTURE_ROUND_ID}`);
          try {
            await waitFor(() => {
              expect(allById(container, BLOCK_ID)).toHaveLength(verdict.workflows.length);
            }, WAIT);
            const blocks = allById(container, BLOCK_ID);
            verdict.workflows.forEach((entry, i) => {
              const block = blocks[i] as HTMLElement;
              expect(byId(block, LABEL_ID)?.textContent).toBe(
                entry.listed ? VERDICT_LISTED_TEXT : VERDICT_NOT_LISTED_TEXT,
              );
              expect(byId(block, ICON_ID)?.querySelector('svg')).not.toBeNull();
              expect(byId(block, VERDICT_BLOCK_EXTRA_IDS.interval)?.textContent).toBe(
                `${formatShare(entry.lower)} to ${formatShare(entry.upper)}`,
              );
              expect(byId(block, VERDICT_BLOCK_EXTRA_IDS.interval)?.textContent).toBe(
                `${String(entry.lower.numerator)}/${String(entry.lower.denominator)} to ${String(entry.upper.numerator)}/${String(entry.upper.denominator)}`,
              );
              expect(byId(block, VERDICT_BLOCK_EXTRA_IDS.n)?.textContent).toBe(
                String(2 * verdict.plan.countedBallotsPerTaskPerWorkflow * verdict.plan.tasksPerWorkflow),
              );
              expect(countedBallotsN(verdict.plan)).toBe(Number(byId(block, VERDICT_BLOCK_EXTRA_IDS.n)?.textContent));
              expect(byId(block, VERDICT_BLOCK_EXTRA_IDS.workflow)?.textContent).toBe(entry.workflowId);
              expect(byId(block, VERDICT_BLOCK_EXTRA_IDS.asOf)).toBeNull();
            });
          } finally {
            cleanup();
            vi.unstubAllGlobals();
          }
        }),
        { numRuns: 100 },
      );
    },
    PROPERTY_TIMEOUT,
  );
});

describe('Feature: vote-ui, Property 21: A 404 on the verdict route never shows loss wording, and distinguishes not-complete from not-found', () => {
  // **Validates: Requirements 6.8, 6.9, 6.10**
  const requestIdArb = fc.stringMatching(/^[a-z0-9-]{4,24}$/);

  it(
    'Feature: vote-ui, Property 21: with the real seam every 404 renders Error_Panel and no verdict wording',
    async () => {
      await fc.assert(
        fc.asyncProperty(requestIdArb, async (requestId) => {
          stubVerdictFetch(() => problemReply(buildProblem('not-found', requestId, {}), 404));
          const { container } = renderVerdict(`/verdicts/${FIXTURE_ROUND_ID}`);
          try {
            await waitFor(() => {
              expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).not.toBeNull();
            }, WAIT);
            expect(byId(container, IDS.notComplete)).toBeNull();
            expect(byId(container, BLOCK_ID)).toBeNull();
            expect(byId(container, LABEL_ID)).toBeNull();
            expect(container.textContent).not.toContain(VERDICT_NOT_LISTED_TEXT);
            expect(container.textContent).not.toContain(VERDICT_NOT_COMPLETE_TEXT);
          } finally {
            cleanup();
            vi.unstubAllGlobals();
          }
        }),
        { numRuns: 100 },
      );
    },
    PROPERTY_TIMEOUT,
  );

  it(
    'Feature: vote-ui, Property 21: when the seam says not complete the screen shows the calm state and no loss wording',
    async () => {
      await fc.assert(
        fc.asyncProperty(requestIdArb, async (requestId) => {
          stubVerdictFetch(() => problemReply(buildProblem('not-found', requestId, {}), 404));
          const { container } = renderVerdict(`/verdicts/${FIXTURE_ROUND_ID}`, { isNotComplete: () => true });
          try {
            await waitFor(() => {
              expect(byId(container, IDS.notComplete)).not.toBeNull();
            }, WAIT);
            expect(byId(container, IDS.notComplete)?.textContent).toBe(VERDICT_NOT_COMPLETE_TEXT);
            expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).toBeNull();
            expect(byId(container, BLOCK_ID)).toBeNull();
            expect(container.textContent).not.toContain(VERDICT_NOT_LISTED_TEXT);
          } finally {
            cleanup();
            vi.unstubAllGlobals();
          }
        }),
        { numRuns: 100 },
      );
    },
    PROPERTY_TIMEOUT,
  );
});
