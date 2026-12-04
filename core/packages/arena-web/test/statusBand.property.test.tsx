// @vitest-environment jsdom
import { GetV1Status200Response, configureApiClient } from '@poppy/api-client';
import { cleanup, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ERROR_PANEL_TEST_IDS, HOME_TEST_IDS, formatStatusLine } from '../src/index.ts';
import { TEST_BASE_URL, buildProblem } from './fixtures/problems.ts';
import { renderArenaRoot } from './fixtures/renderRoot.tsx';

const RUNS = { numRuns: 100 } as const;
const TEST_TIMEOUT_MS = 300_000;
const WAIT = { timeout: 10_000 } as const;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function byId(container: HTMLElement, id: string): HTMLElement | null {
  return container.querySelector(`[data-testid="${id}"]`);
}

const statusArb = fc
  .record({
    usedUsd: fc.option(fc.double({ min: 0, max: 1_000_000, noNaN: true }), { nil: null }),
    capUsd: fc.double({ min: 0.01, max: 1_000_000, noNaN: true }),
    count: fc.option(fc.nat({ max: 1_000_000 }), { nil: null }),
  })
  .map((f) =>
    GetV1Status200Response.parse({
      lastBatchAt: { at: null, evidence: 'fixture' },
      modelBudget: { capUsd: f.capUsd, evidence: 'fixture', usedUsd: f.usedUsd },
      requestId: 'req-status-prop',
      runsCompleted: { count: f.count, evidence: 'fixture' },
    }),
  );

function stubStatus(reply: () => Response): void {
  configureApiClient(TEST_BASE_URL);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(reply())),
  );
}

const PAGES = ['/', '/join', '/vote/$roundId', '/seat-done/$roundId', '/practice/$roundId', '/verdicts', '/verdicts/$roundId', '/judge'];
const pathArb = fc.constantFrom(...PAGES).map((p) => p.replace('$roundId', 'round-1'));

describe('Feature: judge-door, Property 28: the status band renders exactly once above every route', () => {
  // **Validates: Requirements 7.1, 7.4**
  it(
    'Feature: judge-door, Property 28: one band, placed before the route content and outside it',
    async () => {
      await fc.assert(
        fc.asyncProperty(statusArb, pathArb, async (status, path) => {
          try {
            stubStatus(() => new Response(JSON.stringify(status), { status: 200, headers: { 'content-type': 'application/json' } }));
            const { container, getByText } = renderArenaRoot(PAGES, path);
            await waitFor(() => expect(byId(container, HOME_TEST_IDS.status)).not.toBeNull(), WAIT);
            expect(container.querySelectorAll(`[data-testid="${HOME_TEST_IDS.band}"]`)).toHaveLength(1);
            const band = byId(container, HOME_TEST_IDS.band) as HTMLElement;
            const content = getByText(/^page /);
            expect(band.contains(content)).toBe(false);
            expect(band.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
          } finally {
            cleanup();
            vi.unstubAllGlobals();
          }
        }),
        RUNS,
      );
    },
    TEST_TIMEOUT_MS,
  );
});

describe('Feature: judge-door, Property 29: the status line is a pure function of the status response', () => {
  // **Validates: Requirements 7.2**
  it(
    'Feature: judge-door, Property 29: the rendered line equals formatStatusLine of the served body',
    async () => {
      await fc.assert(
        fc.asyncProperty(statusArb, async (status) => {
          try {
            stubStatus(() => new Response(JSON.stringify(status), { status: 200, headers: { 'content-type': 'application/json' } }));
            const { container } = renderArenaRoot(['/']);
            await waitFor(() => expect(byId(container, HOME_TEST_IDS.status)).not.toBeNull(), WAIT);
            const line = formatStatusLine(status);
            expect(byId(container, HOME_TEST_IDS.status)?.textContent).toBe(`${line.spendText} · ${line.runsText}`);
          } finally {
            cleanup();
            vi.unstubAllGlobals();
          }
        }),
        RUNS,
      );
    },
    TEST_TIMEOUT_MS,
  );
});

describe('Feature: judge-door, Property 30: a failed status call leaves the rest of the screen usable', () => {
  // **Validates: Requirements 7.7**
  it(
    'Feature: judge-door, Property 30: the error panel sits in the band, no number shows, and the page content stays',
    async () => {
      await fc.assert(
        fc.asyncProperty(pathArb, async (path) => {
          try {
            const problem = JSON.stringify(buildProblem('internal-error', 'req-band-fail', {}));
            stubStatus(() => new Response(problem, { status: 500, headers: { 'content-type': 'application/problem+json' } }));
            const { container, getByText } = renderArenaRoot(PAGES, path);
            await waitFor(() => expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).not.toBeNull(), WAIT);
            const band = byId(container, HOME_TEST_IDS.band) as HTMLElement;
            expect(band.contains(byId(container, ERROR_PANEL_TEST_IDS.panel))).toBe(true);
            expect(byId(container, ERROR_PANEL_TEST_IDS.retry)).not.toBeNull();
            expect(byId(container, HOME_TEST_IDS.status)).toBeNull();
            expect(band.textContent).not.toMatch(/\$|runs completed/);
            expect(getByText(`page ${PAGES.find((p) => p.replace('$roundId', 'round-1') === path) ?? ''}`)).toBeTruthy();
          } finally {
            cleanup();
            vi.unstubAllGlobals();
          }
        }),
        RUNS,
      );
    },
    TEST_TIMEOUT_MS,
  );
});
