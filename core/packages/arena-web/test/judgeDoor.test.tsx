// @vitest-environment jsdom
import { cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ERROR_PANEL_TEST_IDS,
  JUDGE_DOOR_LOCAL_IDS as IDS,
  JUDGE_DOOR_NO_ROUND_TEXT,
  JUDGE_SESSION_TOKEN_KEY,
  SESSION_ROLE_KEY,
  SESSION_TOKEN_KEY,
  VERDICT_RULE_TEXT,
} from '../src/index.ts';
import { buildProblem } from './fixtures/problems.ts';
import {
  PRACTICE_MARKER_ID,
  VOTE_MARKER_ID,
  redeemBody,
  renderJudgeDoor,
  stubRedeemResponse,
} from './fixtures/renderJoin.tsx';

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function byId(container: HTMLElement, id: string): HTMLElement | null {
  return container.querySelector(`[data-testid="${id}"]`);
}

describe('Judge_Door_Screen', () => {
  it('carries the contract ids and a labelled code field', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000001', 'judge')));
    const { container, findByLabelText } = renderJudgeDoor();
    const field = (await findByLabelText('Invitation code')) as HTMLInputElement;
    expect(field.tagName).toBe('INPUT');
    expect(IDS.screen).toBe('judge-door');
    expect(IDS.submit).toBe('judge-door-enter');
    expect(byId(container, 'judge-door')).not.toBeNull();
    expect(byId(container, 'judge-door-enter')?.getAttribute('type')).toBe('submit');
  });

  it('shows the verdict rule line under the code box, short and without digits', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000001', 'judge')));
    const { container, findByLabelText } = renderJudgeDoor();
    const field = await findByLabelText('Invitation code');
    const line = byId(container, IDS.verdictRule);
    expect(line?.textContent).toBe(VERDICT_RULE_TEXT);
    expect(line?.textContent?.split(/[.!?]\s/).length).toBeLessThanOrEqual(2);
    expect(line?.textContent).not.toMatch(/\d/);
    expect(field.compareDocumentPosition(line as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each(['0e0', '-0', 'true'])('fills the field with %s unchanged and sends nothing', async (value) => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000001', 'judge')));
    const { findByLabelText, history } = renderJudgeDoor(`?code=${value}&round=r1`);
    const field = (await findByLabelText('Invitation code')) as HTMLInputElement;
    expect(field.value).toBe(value);
    await waitFor(() => expect(history.location.search).toBe(''));
    expect((globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
    expect(sessionStorage.getItem(SESSION_TOKEN_KEY)).toBeNull();
    expect(sessionStorage.getItem(JUDGE_SESSION_TOKEN_KEY)).toBeNull();
  });

  it('sends only invitationCode, stores the judge token in its own slot, and goes to practice for a judge', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000002', 'judge')));
    const { container, findByLabelText } = renderJudgeDoor('?code=abc-123&round=round-9');
    await findByLabelText('Invitation code');
    fireEvent.click(byId(container, IDS.submit) as HTMLElement);
    await waitFor(() => expect(byId(container, PRACTICE_MARKER_ID)?.textContent).toBe('round-9'));
    expect(sessionStorage.getItem(JUDGE_SESSION_TOKEN_KEY)).toBe('tok-0000000000000002');
    expect(sessionStorage.getItem(SESSION_TOKEN_KEY)).toBeNull();
    expect(sessionStorage.getItem(SESSION_ROLE_KEY)).toBeNull();
    const call = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(call[1].body).toBe(JSON.stringify({ invitationCode: 'abc-123' }));
  });

  it('keeps a voter mid-seat: a judge code never replaces the voter session', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000012', 'judge')));
    sessionStorage.setItem(SESSION_TOKEN_KEY, 'tok-voter-seat');
    sessionStorage.setItem(SESSION_ROLE_KEY, 'voter');
    const { container, findByLabelText } = renderJudgeDoor('?code=abc-123&round=round-9');
    await findByLabelText('Invitation code');
    fireEvent.click(byId(container, IDS.submit) as HTMLElement);
    await waitFor(() => expect(byId(container, PRACTICE_MARKER_ID)?.textContent).toBe('round-9'));
    expect(sessionStorage.getItem(JUDGE_SESSION_TOKEN_KEY)).toBe('tok-0000000000000012');
    expect(sessionStorage.getItem(SESSION_TOKEN_KEY)).toBe('tok-voter-seat');
    expect(sessionStorage.getItem(SESSION_ROLE_KEY)).toBe('voter');
  });

  it('shows the form with the link code even when a judge session is stored', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000013', 'judge')));
    sessionStorage.setItem(JUDGE_SESSION_TOKEN_KEY, 'tok-judge-old');
    const { container, findByLabelText, history } = renderJudgeDoor('?code=new-code&round=round-9');
    const field = (await findByLabelText('Invitation code')) as HTMLInputElement;
    expect(field.value).toBe('new-code');
    await waitFor(() => expect(history.location.search).toBe(''));
    expect(history.location.pathname).toBe('/judge');
    expect(byId(container, PRACTICE_MARKER_ID)).toBeNull();
    expect((globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
    fireEvent.click(byId(container, IDS.submit) as HTMLElement);
    await waitFor(() => expect(byId(container, PRACTICE_MARKER_ID)?.textContent).toBe('round-9'));
    expect(sessionStorage.getItem(JUDGE_SESSION_TOKEN_KEY)).toBe('tok-0000000000000013');
  });

  it('goes to the vote route for a voter with a round', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000003', 'voter')));
    sessionStorage.setItem(JUDGE_SESSION_TOKEN_KEY, 'tok-judge-kept');
    const { container, findByLabelText } = renderJudgeDoor('?code=abc-123&round=round-4');
    await findByLabelText('Invitation code');
    fireEvent.click(byId(container, IDS.submit) as HTMLElement);
    await waitFor(() => expect(byId(container, VOTE_MARKER_ID)?.textContent).toBe('round-4'));
    expect(sessionStorage.getItem(SESSION_TOKEN_KEY)).toBe('tok-0000000000000003');
    expect(sessionStorage.getItem(SESSION_ROLE_KEY)).toBe('voter');
    expect(sessionStorage.getItem(JUDGE_SESSION_TOKEN_KEY)).toBe('tok-judge-kept');
  });

  it('shows the choose-a-round line and a Home link when no round is known', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000004', 'judge')));
    const { container, findByLabelText } = renderJudgeDoor('?code=abc-123');
    await findByLabelText('Invitation code');
    fireEvent.click(byId(container, IDS.submit) as HTMLElement);
    await waitFor(() => expect(byId(container, IDS.noRound)).not.toBeNull());
    expect(byId(container, IDS.noRound)?.textContent).toContain(JUDGE_DOOR_NO_ROUND_TEXT);
    expect(byId(container, IDS.homeLink)?.getAttribute('href')).toBe('/');
    expect(sessionStorage.getItem(JUDGE_SESSION_TOKEN_KEY)).toBe('tok-0000000000000004');
  });

  it('shows the Error_Panel on failure and keeps the field editable', async () => {
    stubRedeemResponse(404, JSON.stringify(buildProblem('not-found', 'req-door-err', {})), 'application/problem+json');
    const { container, findByLabelText } = renderJudgeDoor('?code=nope-code&round=r1');
    const field = (await findByLabelText('Invitation code')) as HTMLInputElement;
    fireEvent.click(byId(container, IDS.submit) as HTMLElement);
    await waitFor(() => expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).not.toBeNull());
    expect(field.disabled).toBe(false);
    expect(field.readOnly).toBe(false);
    fireEvent.change(field, { target: { value: 'again' } });
    expect(field.value).toBe('again');
    expect(sessionStorage.getItem(SESSION_TOKEN_KEY)).toBeNull();
    expect(sessionStorage.getItem(JUDGE_SESSION_TOKEN_KEY)).toBeNull();
  });

  it('moves focus to the heading on mount', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000001', 'judge')));
    const { container, findByLabelText } = renderJudgeDoor();
    await findByLabelText('Invitation code');
    await waitFor(() => expect(document.activeElement).toBe(container.querySelector('h1')));
  });
});
