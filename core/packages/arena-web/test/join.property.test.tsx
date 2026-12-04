// @vitest-environment jsdom
import { cleanup, fireEvent, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ERROR_PANEL_TEST_IDS,
  JOIN_TEST_IDS as IDS,
  JUDGE_SESSION_TOKEN_KEY,
  SESSION_ROLE_KEY,
  SESSION_TOKEN_KEY,
} from '../src/index.ts';
import { buildProblem } from './fixtures/problems.ts';
import { PRACTICE_MARKER_ID, VOTE_MARKER_ID, redeemBody, renderJoin, stubRedeemResponse } from './fixtures/renderJoin.tsx';

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Each property renders the router 100 times in jsdom. Testing Library's default 1000 ms per wait
// and vitest's default 5000 ms per test are wall-clock budgets that a loaded machine can exceed;
// fast-check then reports the slow run as a counterexample and keeps failing while it shrinks.
// These budgets only allow for slow machines. A screen that never reaches the awaited state
// still fails, and every assertion below is unchanged.
const WAIT = { timeout: 10_000 } as const;
const PROPERTY_TIMEOUT_MS = 120_000;

function byId(container: HTMLElement, id: string): HTMLElement | null {
  return container.querySelector(`[data-testid="${id}"]`);
}

// Invitation codes are exactly 22 base64url characters (the seed uses
// randomBytes(16).toString('base64url')), so the property runs over that shape. Short strings
// such as "0e0" are not codes the API issues; the router reads them as JSON numbers.
const anyCode = fc.stringMatching(/^[A-Za-z0-9_-]{22}$/);
const secretCode = fc.stringMatching(/^[A-Za-z0-9]{24,40}$/).map((s) => `code${s}`);
const secretToken = fc.stringMatching(/^[A-Za-z0-9_-]{24,48}$/).map((s) => `tok${s}`);

function spyOnConsole(): { calls: () => string } {
  const spies = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => undefined),
  );
  return { calls: () => spies.map((spy) => JSON.stringify(spy.mock.calls)).join('\n') };
}

describe('Feature: vote-ui, Property 3: Join code round-trips from URL to field and is stripped', () => {
  // **Validates: Requirements 3.2**
  it('Feature: vote-ui, Property 3: the field holds the code, the address loses it, nothing is submitted', async () => {
    await fc.assert(
      fc.asyncProperty(anyCode, async (code) => {
        stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000001')));
        const query = new URLSearchParams({ code }).toString();
        const { findByLabelText, history } = renderJoin(`?${query}`);
        try {
          const field = (await findByLabelText('Invitation code', {}, WAIT)) as HTMLInputElement;
          expect(field.value).toBe(code);
          await waitFor(() => {
            expect(new URLSearchParams(history.location.search).has('code')).toBe(false);
          }, WAIT);
          expect(field.value).toBe(code);
          expect((globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
        } finally {
          cleanup();
        }
      }),
      { numRuns: 100 },
    );
  }, PROPERTY_TIMEOUT_MS);
});

describe('Feature: judge-door, Property 2: Entry params are captured once and never drift', () => {
  // **Validates: Requirements 8.9**
  it('Feature: judge-door, Property 2: a later change of the address leaves the captured code in the field', async () => {
    await fc.assert(
      fc.asyncProperty(anyCode, anyCode, async (first, later) => {
        stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000001')));
        const { findByLabelText, history } = renderJoin(`?${new URLSearchParams({ code: first }).toString()}`);
        try {
          const field = (await findByLabelText('Invitation code', {}, WAIT)) as HTMLInputElement;
          await waitFor(() => {
            expect(new URLSearchParams(history.location.search).has('code')).toBe(false);
          }, WAIT);
          history.push(`/join?${new URLSearchParams({ code: later }).toString()}`);
          await waitFor(() => {
            expect(new URLSearchParams(history.location.search).get('code')).toBe(later);
          }, WAIT);
          expect(field.value).toBe(first);
        } finally {
          cleanup();
        }
      }),
      { numRuns: 100 },
    );
  }, PROPERTY_TIMEOUT_MS);
});

describe('Feature: vote-ui, Property 5: Successful redeem stores exactly the returned token and never leaks it', () => {
  // **Validates: Requirements 3.4, 3.5**
  it('Feature: vote-ui, Property 5: the token is only in sessionStorage; the code and token are nowhere else', async () => {
    await fc.assert(
      fc.asyncProperty(secretCode, secretToken, async (code, token) => {
        const consoleSpy = spyOnConsole();
        stubRedeemResponse(200, JSON.stringify(redeemBody(token)));
        const { container, findByLabelText, history } = renderJoin(
          `?${new URLSearchParams({ code, round: 'round-1' }).toString()}`,
        );
        try {
          await findByLabelText('Invitation code', {}, WAIT);
          fireEvent.click(byId(container, IDS.submit) as HTMLElement);
          await waitFor(() => expect(byId(container, VOTE_MARKER_ID)).not.toBeNull(), WAIT);

          expect(sessionStorage.getItem(SESSION_TOKEN_KEY)).toBe(token);
          // The token and its role are the only two session entries (judge-door Requirement 2.1).
          expect(sessionStorage.getItem(SESSION_ROLE_KEY)).toBe('voter');
          expect(sessionStorage.length).toBe(2);
          expect(localStorage.length).toBe(0);
          expect(document.cookie).toBe('');
          const url = history.location.href;
          expect(url).not.toContain(token);
          expect(url).not.toContain(code);
          expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).toBeNull();
          const logged = consoleSpy.calls();
          expect(logged).not.toContain(token);
          expect(logged).not.toContain(code);
        } finally {
          cleanup();
          vi.restoreAllMocks();
          sessionStorage.clear();
        }
      }),
      { numRuns: 100 },
    );
  }, PROPERTY_TIMEOUT_MS);

  it('Feature: vote-ui, Property 5: a failed redeem stores no token and leaks the code nowhere', async () => {
    await fc.assert(
      fc.asyncProperty(secretCode, async (code) => {
        const consoleSpy = spyOnConsole();
        const problem = buildProblem('not-found', 'req-join-err', {});
        stubRedeemResponse(404, JSON.stringify(problem), 'application/problem+json');
        const { container, findByLabelText, history } = renderJoin(`?${new URLSearchParams({ code }).toString()}`);
        try {
          await findByLabelText('Invitation code', {}, WAIT);
          fireEvent.click(byId(container, IDS.submit) as HTMLElement);
          await waitFor(() => expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).not.toBeNull(), WAIT);

          expect(byId(container, ERROR_PANEL_TEST_IDS.panel)?.textContent).not.toContain(code);
          expect(history.location.href).not.toContain(code);
          expect(sessionStorage.length).toBe(0);
          expect(localStorage.length).toBe(0);
          expect(document.cookie).toBe('');
          expect(consoleSpy.calls()).not.toContain(code);
        } finally {
          cleanup();
          vi.restoreAllMocks();
        }
      }),
      { numRuns: 100 },
    );
  }, PROPERTY_TIMEOUT_MS);
});

describe('Feature: judge-door, Property 7: A stored session skips redeem and routes by stored role', () => {
  // **Validates: Requirements 2.4, 2.5**
  it('Feature: judge-door, Property 7: a stored token with a round goes straight to the role route', async () => {
    const roundArb = fc.stringMatching(/^[A-Za-z0-9_-]{1,20}$/);
    const roleArb = fc.option(fc.constantFrom('voter', 'judge'), { nil: null });
    await fc.assert(
      fc.asyncProperty(roundArb, roleArb, secretToken, async (round, role, token) => {
        stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000001')));
        // A judge session lives in its own slot; a voter session, with or without its role,
        // in the voter slot.
        if (role === 'judge') {
          sessionStorage.setItem(JUDGE_SESSION_TOKEN_KEY, token);
        } else {
          sessionStorage.setItem(SESSION_TOKEN_KEY, token);
          if (role !== null) sessionStorage.setItem(SESSION_ROLE_KEY, role);
        }
        const { container } = renderJoin(`?${new URLSearchParams({ round }).toString()}`);
        try {
          const marker = role === 'judge' ? PRACTICE_MARKER_ID : VOTE_MARKER_ID;
          await waitFor(() => expect(byId(container, marker)?.textContent).toBe(round), WAIT);
          expect((globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
        } finally {
          cleanup();
          sessionStorage.clear();
        }
      }),
      { numRuns: 100 },
    );
  }, PROPERTY_TIMEOUT_MS);

  it('Feature: judge-door, Property 7: a link with a code shows the form over any stored session', async () => {
    const roundArb = fc.option(fc.stringMatching(/^[A-Za-z0-9_-]{1,20}$/), { nil: null });
    const slotsArb = fc.record({ voter: fc.boolean(), judge: fc.boolean() });
    await fc.assert(
      fc.asyncProperty(anyCode, roundArb, slotsArb, secretToken, async (code, round, slots, token) => {
        stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000001')));
        if (slots.voter) sessionStorage.setItem(SESSION_TOKEN_KEY, `${token}v`);
        if (slots.judge) sessionStorage.setItem(JUDGE_SESSION_TOKEN_KEY, `${token}j`);
        const params = new URLSearchParams({ code });
        if (round !== null) params.set('round', round);
        const { container, findByLabelText, history } = renderJoin(`?${params.toString()}`);
        try {
          const field = (await findByLabelText('Invitation code', {}, WAIT)) as HTMLInputElement;
          expect(field.value).toBe(code);
          await waitFor(() => expect(history.location.search).toBe(''), WAIT);
          expect(history.location.pathname).toBe('/join');
          expect(byId(container, VOTE_MARKER_ID)).toBeNull();
          expect(byId(container, PRACTICE_MARKER_ID)).toBeNull();
          expect((globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
        } finally {
          cleanup();
          sessionStorage.clear();
        }
      }),
      { numRuns: 100 },
    );
  }, PROPERTY_TIMEOUT_MS);
});
