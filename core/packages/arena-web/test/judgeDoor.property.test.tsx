// @vitest-environment jsdom
import { cleanup, fireEvent, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ERROR_PANEL_TEST_IDS,
  JUDGE_DOOR_LOCAL_IDS as IDS,
  JUDGE_SESSION_TOKEN_KEY,
  SESSION_ROLE_KEY,
  SESSION_TOKEN_KEY,
  clearJudgeSessionToken,
  clearSessionToken,
  getJudgeSessionToken,
  getSessionRole,
  getSessionToken,
  setJudgeSessionToken,
  setSessionRole,
  setSessionToken,
} from '../src/index.ts';
import { contractProblemArb } from './fixtures/problems.ts';
import {
  PRACTICE_MARKER_ID,
  VOTE_MARKER_ID,
  redeemBody,
  renderJudgeDoor,
  stubRedeemResponse,
} from './fixtures/renderJoin.tsx';

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Each property renders the router 100 times in jsdom; the budgets only allow for slow machines.
const WAIT = { timeout: 10_000 } as const;
const PROPERTY_TIMEOUT_MS = 120_000;
const RUNS = { numRuns: 100 } as const;

function byId(container: HTMLElement, id: string): HTMLElement | null {
  return container.querySelector(`[data-testid="${id}"]`);
}

function fetchCalls(): [string, RequestInit][] {
  return (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls as [string, RequestInit][];
}

const roleArb = fc.constantFrom('voter', 'judge') as fc.Arbitrary<'voter' | 'judge'>;
const roundArb = fc.stringMatching(/^[A-Za-z0-9_-]{1,20}$/);
const anyCode = fc.stringMatching(/^[A-Za-z0-9_-]{22}$/);
// Printable ascii, so the browser input never rewrites the value.
const typedCode = fc.stringMatching(/^[ -~]{1,40}$/);
const secretCode = fc.stringMatching(/^[A-Za-z0-9]{24,40}$/).map((s) => `code${s}`);
const secretToken = fc.stringMatching(/^[A-Za-z0-9_-]{24,48}$/).map((s) => `tok${s}`);

function spyOnConsole(): { calls: () => string } {
  const spies = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => undefined),
  );
  return { calls: () => spies.map((spy) => JSON.stringify(spy.mock.calls)).join('\n') };
}

describe('Feature: judge-door, Property 3: Judge door fills and holds the code field exactly', () => {
  // **Validates: Requirements 1.3, 1.4**
  it('Feature: judge-door, Property 3: the field holds the entry code, then holds typed text exactly', async () => {
    await fc.assert(
      fc.asyncProperty(anyCode, typedCode, async (code, typed) => {
        stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000001', 'judge')));
        const { findByLabelText } = renderJudgeDoor(`?${new URLSearchParams({ code }).toString()}`);
        try {
          const field = (await findByLabelText('Invitation code', {}, WAIT)) as HTMLInputElement;
          expect(field.value).toBe(code);
          expect(fetchCalls()).toHaveLength(0);
          fireEvent.change(field, { target: { value: typed } });
          expect(field.value).toBe(typed);
        } finally {
          cleanup();
        }
      }),
      RUNS,
    );
  }, PROPERTY_TIMEOUT_MS);
});

describe('Feature: judge-door, Property 4: Redeem sends only the invitation code', () => {
  // **Validates: Requirements 1.5**
  it('Feature: judge-door, Property 4: one POST whose body is { invitationCode } and nothing else', async () => {
    await fc.assert(
      fc.asyncProperty(typedCode, async (code) => {
        stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000001', 'judge')));
        const { container, findByLabelText } = renderJudgeDoor('?round=r1');
        try {
          const field = await findByLabelText('Invitation code', {}, WAIT);
          fireEvent.change(field, { target: { value: code } });
          fireEvent.click(byId(container, IDS.submit) as HTMLElement);
          await waitFor(() => expect(fetchCalls()).toHaveLength(1), WAIT);
          expect(fetchCalls()[0]?.[1].body).toBe(JSON.stringify({ invitationCode: code }));
          expect(fetchCalls()[0]?.[1].method).toBe('POST');
        } finally {
          cleanup();
          sessionStorage.clear();
        }
      }),
      RUNS,
    );
  }, PROPERTY_TIMEOUT_MS);
});

describe('Feature: judge-door, Property 5: Successful redeem routes by role and round presence', () => {
  // **Validates: Requirements 1.7, 1.8, 1.9, 2.2, 2.3**
  it('Feature: judge-door, Property 5: the judge door routes by role and round', async () => {
    await fc.assert(
      fc.asyncProperty(roleArb, fc.option(roundArb, { nil: null }), anyCode, async (role, round, code) => {
        stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000001', role)));
        const params = new URLSearchParams({ code });
        if (round !== null) params.set('round', round);
        const { container, findByLabelText } = renderJudgeDoor(`?${params.toString()}`);
        try {
          await findByLabelText('Invitation code', {}, WAIT);
          fireEvent.click(byId(container, IDS.submit) as HTMLElement);
          if (round === null) {
            await waitFor(() => expect(byId(container, IDS.noRound)).not.toBeNull(), WAIT);
            expect(byId(container, IDS.homeLink)?.getAttribute('href')).toBe('/');
            expect(byId(container, PRACTICE_MARKER_ID)).toBeNull();
            expect(byId(container, VOTE_MARKER_ID)).toBeNull();
          } else {
            const marker = role === 'judge' ? PRACTICE_MARKER_ID : VOTE_MARKER_ID;
            const other = role === 'judge' ? VOTE_MARKER_ID : PRACTICE_MARKER_ID;
            await waitFor(() => expect(byId(container, marker)?.textContent).toBe(round), WAIT);
            expect(byId(container, other)).toBeNull();
          }
        } finally {
          cleanup();
          sessionStorage.clear();
        }
      }),
      RUNS,
    );
  }, PROPERTY_TIMEOUT_MS);
});

describe('Feature: judge-door, Property 6: Successful redeem always stores token and role together', () => {
  // **Validates: Requirements 1.6, 2.1**
  it('Feature: judge-door, Property 6: redeem stores the token in its role slot and never touches the other', async () => {
    await fc.assert(
      fc.asyncProperty(secretToken, roleArb, secretToken, async (token, role, other) => {
        stubRedeemResponse(200, JSON.stringify(redeemBody(token, role)));
        // The other session is already in the tab and must survive the redemption.
        if (role === 'judge') {
          setSessionToken(other);
          setSessionRole('voter');
        } else {
          setJudgeSessionToken(other);
        }
        const { container, findByLabelText } = renderJudgeDoor('?code=abc-123');
        try {
          await findByLabelText('Invitation code', {}, WAIT);
          fireEvent.click(byId(container, IDS.submit) as HTMLElement);
          if (role === 'judge') {
            await waitFor(() => expect(getJudgeSessionToken()).toBe(token), WAIT);
            expect(getSessionToken()).toBe(other);
            expect(getSessionRole()).toBe('voter');
            clearJudgeSessionToken();
            expect(getJudgeSessionToken()).toBeNull();
            expect(getSessionToken()).toBe(other);
          } else {
            await waitFor(() => expect(getSessionToken()).toBe(token), WAIT);
            expect(getSessionRole()).toBe('voter');
            expect(getJudgeSessionToken()).toBe(other);
            clearSessionToken();
            expect(getSessionToken()).toBeNull();
            expect(getSessionRole()).toBeNull();
            expect(getJudgeSessionToken()).toBe(other);
          }
        } finally {
          cleanup();
          sessionStorage.clear();
        }
      }),
      RUNS,
    );
  }, PROPERTY_TIMEOUT_MS);

  it('Feature: judge-door, Property 6: clearSessionToken removes both whatever was stored before', () => {
    fc.assert(
      fc.property(secretToken, roleArb, fc.option(roleArb, { nil: null }), (token, role, prior) => {
        if (prior !== null) setSessionRole(prior);
        setSessionToken(token);
        setSessionRole(role);
        expect(sessionStorage.getItem(SESSION_TOKEN_KEY)).toBe(token);
        expect(sessionStorage.getItem(SESSION_ROLE_KEY)).toBe(role);
        clearSessionToken();
        expect(sessionStorage.length).toBe(0);
      }),
      RUNS,
    );
  });
});

describe('Feature: judge-door, Property 8: Redeem failure never disables the code field', () => {
  // **Validates: Requirements 1.10**
  it('Feature: judge-door, Property 8: after any problem the panel shows and the field stays editable', async () => {
    await fc.assert(
      fc.asyncProperty(contractProblemArb, anyCode, async (problem, code) => {
        const status = (problem as { status: number }).status;
        stubRedeemResponse(status, JSON.stringify(problem), 'application/problem+json');
        const { container, findByLabelText } = renderJudgeDoor(`?${new URLSearchParams({ code }).toString()}`);
        try {
          const field = (await findByLabelText('Invitation code', {}, WAIT)) as HTMLInputElement;
          fireEvent.click(byId(container, IDS.submit) as HTMLElement);
          await waitFor(() => expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).not.toBeNull(), WAIT);
          expect(field.disabled).toBe(false);
          expect(field.readOnly).toBe(false);
        } finally {
          cleanup();
        }
      }),
      RUNS,
    );
  }, PROPERTY_TIMEOUT_MS);
});

describe('Feature: judge-door, Property 9: The invitation code and session token never leak', () => {
  // **Validates: Requirements 1.11, 1.12**
  it('Feature: judge-door, Property 9: success leaks nothing beyond sessionStorage', async () => {
    await fc.assert(
      fc.asyncProperty(secretCode, secretToken, roleArb, async (code, token, role) => {
        const consoleSpy = spyOnConsole();
        stubRedeemResponse(200, JSON.stringify(redeemBody(token, role)));
        const { container, findByLabelText, history } = renderJudgeDoor(
          `?${new URLSearchParams({ code, round: 'round-1' }).toString()}`,
        );
        try {
          await findByLabelText('Invitation code', {}, WAIT);
          fireEvent.click(byId(container, IDS.submit) as HTMLElement);
          await waitFor(
            () =>
              expect(byId(container, role === 'judge' ? PRACTICE_MARKER_ID : VOTE_MARKER_ID)).not.toBeNull(),
            WAIT,
          );
          expect(sessionStorage.getItem(role === 'judge' ? JUDGE_SESSION_TOKEN_KEY : SESSION_TOKEN_KEY)).toBe(token);
          expect(sessionStorage.getItem(role === 'judge' ? SESSION_TOKEN_KEY : JUDGE_SESSION_TOKEN_KEY)).toBeNull();
          expect(localStorage.length).toBe(0);
          expect(document.cookie).toBe('');
          expect(history.location.search).toBe('');
          expect(history.location.href).not.toContain(code);
          expect(history.location.href).not.toContain(token);
          expect(container.textContent).not.toContain(code);
          const logged = consoleSpy.calls();
          expect(logged).not.toContain(token);
          expect(logged).not.toContain(code);
        } finally {
          cleanup();
          vi.restoreAllMocks();
          sessionStorage.clear();
        }
      }),
      RUNS,
    );
  }, PROPERTY_TIMEOUT_MS);

  it('Feature: judge-door, Property 9: failure stores nothing and leaks the code nowhere', async () => {
    await fc.assert(
      fc.asyncProperty(secretCode, contractProblemArb, async (code, problem) => {
        const consoleSpy = spyOnConsole();
        const status = (problem as { status: number }).status;
        stubRedeemResponse(status, JSON.stringify(problem), 'application/problem+json');
        const { container, findByLabelText, history } = renderJudgeDoor(
          `?${new URLSearchParams({ code }).toString()}`,
        );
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
      RUNS,
    );
  }, PROPERTY_TIMEOUT_MS);
});

describe('Feature: judge-door, Property 32: Heading focus follows every qualifying state change', () => {
  // **Validates: Requirements 11.1**
  it('Feature: judge-door, Property 32: the heading has focus on mount and after the content swap', async () => {
    await fc.assert(
      fc.asyncProperty(roleArb, anyCode, async (role, code) => {
        stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000001', role)));
        const { container, findByLabelText } = renderJudgeDoor(`?${new URLSearchParams({ code }).toString()}`);
        try {
          await findByLabelText('Invitation code', {}, WAIT);
          const heading = container.querySelector('h1');
          await waitFor(() => expect(document.activeElement).toBe(heading), WAIT);
          fireEvent.click(byId(container, IDS.submit) as HTMLElement);
          await waitFor(() => expect(byId(container, IDS.noRound)).not.toBeNull(), WAIT);
          await waitFor(() => expect(document.activeElement).toBe(container.querySelector('h1')), WAIT);
        } finally {
          cleanup();
          sessionStorage.clear();
        }
      }),
      RUNS,
    );
  }, PROPERTY_TIMEOUT_MS);
});
