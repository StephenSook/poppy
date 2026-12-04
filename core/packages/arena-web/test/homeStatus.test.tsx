// @vitest-environment jsdom
import { configureApiClient, GetV1Status200Response } from '@poppy/api-client';
import { cleanup, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ERROR_PANEL_TEST_IDS,
  HOME_TEST_IDS as IDS,
  RUNS_NOT_MEASURED_TEXT,
  SPEND_NOT_MEASURED_TEXT,
  formatStatusLine,
  rowLabel,
} from '../src/index.ts';
import { buildProblem, TEST_BASE_URL } from './fixtures/problems.ts';
import { arenasBody, renderHome, statusBody, stubArenasResponse } from './fixtures/renderHome.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type QueryState = 'pending' | 'error' | 'success';

function stubStates(arenas: QueryState, status: QueryState, arenasJson: unknown): void {
  configureApiClient(TEST_BASE_URL);
  const problem = JSON.stringify(buildProblem('internal-error', 'req-state-0001', {}));
  const respond = (state: QueryState, body: unknown): Promise<Response> => {
    if (state === 'pending') return new Promise<Response>(() => undefined);
    if (state === 'error') {
      return Promise.resolve(new Response(problem, { status: 500, headers: { 'content-type': 'application/problem+json' } }));
    }
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
  };
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      return url.includes('/v1/status') ? respond(status, statusBody()) : respond(arenas, arenasJson);
    }),
  );
}

function arenaItems(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    arenaId: `arena-${String(i)}`,
    currentRoundId: i % 2 === 0 ? `round-${String(i)}` : null,
    name: `name${String(i)}`,
    seeded: false,
    summary: `summary${String(i)}`,
    arenaKind: 'design',
  }));
}

const statusArb = fc
  .record({
    usedUsd: fc.option(fc.double({ min: 0, max: 1_000_000, noNaN: true }), { nil: null }),
    capUsd: fc.double({ min: 0.01, max: 1_000_000, noNaN: true }),
    count: fc.option(fc.nat({ max: 1_000_000 }), { nil: null }),
  })
  .map((f) => GetV1Status200Response.parse({
    lastBatchAt: { at: null, evidence: 'fixture' },
    modelBudget: { capUsd: f.capUsd, evidence: 'fixture', usedUsd: f.usedUsd },
    requestId: 'req-status-prop',
    runsCompleted: { count: f.count, evidence: 'fixture' },
  }));

describe('formatStatusLine', () => {
  it('Feature: ui-polish, Property 2: never fabricates a number', () => {
    // **Validates: Requirements 2.2, 2.3**
    fc.assert(
      fc.property(statusArb, (status) => {
        const { spendText, runsText } = formatStatusLine(status);
        const used = status.modelBudget.usedUsd;
        if (used === null) {
          expect(spendText).toBe(SPEND_NOT_MEASURED_TEXT);
          expect(spendText).not.toMatch(/\d/);
        } else {
          expect(spendText).toContain(String(used));
          expect(spendText).toContain(String(status.modelBudget.capUsd));
        }
        const count = status.runsCompleted.count;
        if (count === null) {
          expect(runsText).toBe(RUNS_NOT_MEASURED_TEXT);
          expect(runsText).not.toMatch(/\d/);
        } else {
          expect(runsText).toBe(`${String(count)} runs completed`);
        }
      }),
      { numRuns: 100 },
    );
  });

  it('prints the values as given and not-measured text for both nulls', () => {
    const measured = formatStatusLine(statusBody({ usedUsd: 3.5, capUsd: 50, count: 12 }));
    expect(measured.spendText).toBe('model spend $3.5 of $50 cap');
    expect(measured.runsText).toBe('12 runs completed');
    const empty = formatStatusLine(statusBody({ usedUsd: null, capUsd: 50, count: null }));
    expect(empty).toStrictEqual({ spendText: SPEND_NOT_MEASURED_TEXT, runsText: RUNS_NOT_MEASURED_TEXT });
  });
});

describe('rowLabel', () => {
  it('Feature: ui-polish, Property 3: labels are sequential, 1-based and zero-padded', () => {
    // **Validates: Requirements 2.5**
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 500 }), (n) => {
        const labels = Array.from({ length: n }, (_, i) => rowLabel(i));
        labels.forEach((label, i) => {
          expect(label).toBe(String(i + 1).padStart(2, '0'));
          expect(label.length).toBeGreaterThanOrEqual(2);
        });
        expect(new Set(labels).size).toBe(n);
      }),
      { numRuns: 100 },
    );
  });

  it('starts at 01 and 02', () => {
    expect([rowLabel(0), rowLabel(1), rowLabel(8), rowLabel(9)]).toStrictEqual(['01', '02', '09', '10']);
  });
});

describe('HomeScreen landing frame', () => {
  it('renders the index labels in list order, separated by 3 px ink rules', async () => {
    stubArenasResponse(200, JSON.stringify(arenasBody(arenaItems(3))));
    const { container } = renderHome({ heading: 'h', statusLine: 's', outputKind: 'html' });
    await waitFor(() => expect(container.querySelector(`[data-testid="${IDS.list}"]`)).not.toBeNull());
    const labels = [...container.querySelectorAll(`[data-testid="${IDS.index}"]`)].map((el) => el.textContent);
    expect(labels).toStrictEqual(['01', '02', '03']);
    const row = container.querySelector(`[data-testid="${IDS.item}"]`);
    expect(row?.className).toContain('border-b-[3px]');
    expect(row?.className).toContain('border-ink');
  });

  it('shows the wordmark and the measured status line in the sticky band', async () => {
    stubArenasResponse(200, JSON.stringify(arenasBody([])));
    const { container } = renderHome();
    await waitFor(() => expect(container.querySelector(`[data-testid="${IDS.status}"]`)).not.toBeNull());
    const band = container.querySelector(`[data-testid="${IDS.band}"]`);
    expect(band?.className).toContain('sticky');
    expect(band?.textContent).toContain('poppy');
    const line = container.querySelector(`[data-testid="${IDS.status}"]`);
    expect(line?.textContent).toContain('model spend $3.5 of $50 cap');
    expect(line?.textContent).toContain('12 runs completed');
    expect(line?.querySelector('.font-mono')).not.toBeNull();
  });

  it('shows not-yet-measured text for null fields', async () => {
    stubArenasResponse(200, JSON.stringify(arenasBody([])));
    const fetchStub = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.includes('/v1/status')) {
          return Promise.resolve(
            new Response(JSON.stringify(statusBody({ usedUsd: null, capUsd: 50, count: null })), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
          );
        }
        return fetchStub(input, init);
      }),
    );
    const { container } = renderHome();
    await waitFor(() => expect(container.querySelector(`[data-testid="${IDS.status}"]`)).not.toBeNull());
    const text = container.querySelector(`[data-testid="${IDS.status}"]`)?.textContent ?? '';
    expect(text).toContain(SPEND_NOT_MEASURED_TEXT);
    expect(text).toContain(RUNS_NOT_MEASURED_TEXT);
    expect(text).not.toMatch(/\d/);
  });

  it('shows the Error_Panel in the band and no number when the status request fails', async () => {
    stubStates('success', 'error', arenasBody([]));
    const { container } = renderHome();
    await waitFor(() => expect(container.querySelector(`[data-testid="${ERROR_PANEL_TEST_IDS.panel}"]`)).not.toBeNull());
    const band = container.querySelector(`[data-testid="${IDS.band}"]`);
    expect(band?.querySelector(`[data-testid="${ERROR_PANEL_TEST_IDS.panel}"]`)).not.toBeNull();
    expect(container.querySelector(`[data-testid="${IDS.status}"]`)).toBeNull();
    expect(band?.textContent).not.toMatch(/\$|runs completed/);
  });

  it('Feature: ui-polish, Property 4: exactly one primary-variant control in every query state', async () => {
    // **Validates: Requirements 2.6**
    const stateArb = fc.constantFrom<QueryState>('pending', 'error', 'success');
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 8 }), stateArb, stateArb, async (n, arenas, status) => {
        stubStates(arenas, status, arenasBody(arenaItems(n)));
        const { container } = renderHome();
        try {
          await waitFor(() => {
            expect(container.querySelector(`[data-testid="${IDS.screen}"]`)).not.toBeNull();
          });
          const errors = (arenas === 'error' ? 1 : 0) + (status === 'error' ? 1 : 0);
          if (errors > 0) {
            await waitFor(() => {
              expect(container.querySelectorAll(`[data-testid="${ERROR_PANEL_TEST_IDS.panel}"]`)).toHaveLength(errors);
            });
          }
          if (arenas === 'success') {
            await waitFor(() => {
              expect(container.querySelector(`[data-testid="${n === 0 ? IDS.empty : IDS.list}"]`)).not.toBeNull();
            });
          }
          expect(container.querySelectorAll('[data-variant="primary"]')).toHaveLength(1);
          expect(container.querySelector('[data-variant="primary"]')?.textContent).toBe('Have an invite code?');
        } finally {
          cleanup();
        }
      }),
      { numRuns: 100 },
    );
  });
});
