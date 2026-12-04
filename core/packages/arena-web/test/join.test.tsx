// @vitest-environment jsdom
import { cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ERROR_PANEL_TEST_IDS,
  JOIN_HALLOWEEN_TEXT,
  JOIN_TEST_IDS as IDS,
  JUDGE_SESSION_TOKEN_KEY,
  SESSION_ROLE_KEY,
  SESSION_TOKEN_KEY,
} from '../src/index.ts';
import { capitalisedBrandPattern } from './fixtures/brandCase.ts';
import { buildProblem } from './fixtures/problems.ts';
import { PRACTICE_MARKER_ID, VOTE_MARKER_ID, redeemBody, renderJoin, stubRedeemResponse } from './fixtures/renderJoin.tsx';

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

describe('Join_Screen role routing', () => {
  it('goes to the practice route when the redeemed role is judge', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000005', 'judge')));
    const { container, findByLabelText } = renderJoin('?code=abc-123&round=round-2');
    await findByLabelText('Invitation code');
    fireEvent.click(byId(container, IDS.submit) as HTMLElement);
    await waitFor(() => expect(byId(container, PRACTICE_MARKER_ID)?.textContent).toBe('round-2'));
    expect(sessionStorage.getItem(JUDGE_SESSION_TOKEN_KEY)).toBe('tok-0000000000000005');
    expect(sessionStorage.getItem(SESSION_TOKEN_KEY)).toBeNull();
    expect(sessionStorage.getItem(SESSION_ROLE_KEY)).toBeNull();
  });

  it('keeps a stored voter session when a judge code is redeemed', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000015', 'judge')));
    sessionStorage.setItem(SESSION_TOKEN_KEY, 'tok-voter-seat');
    sessionStorage.setItem(SESSION_ROLE_KEY, 'voter');
    const { container, findByLabelText } = renderJoin('?code=abc-123&round=round-2');
    await findByLabelText('Invitation code');
    fireEvent.click(byId(container, IDS.submit) as HTMLElement);
    await waitFor(() => expect(byId(container, PRACTICE_MARKER_ID)?.textContent).toBe('round-2'));
    expect(sessionStorage.getItem(JUDGE_SESSION_TOKEN_KEY)).toBe('tok-0000000000000015');
    expect(sessionStorage.getItem(SESSION_TOKEN_KEY)).toBe('tok-voter-seat');
    expect(sessionStorage.getItem(SESSION_ROLE_KEY)).toBe('voter');
  });

  it('keeps a stored judge session when a voter code is redeemed', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000016', 'voter')));
    sessionStorage.setItem(JUDGE_SESSION_TOKEN_KEY, 'tok-judge-kept');
    const { container, findByLabelText } = renderJoin('?code=abc-123&round=round-2');
    await findByLabelText('Invitation code');
    fireEvent.click(byId(container, IDS.submit) as HTMLElement);
    await waitFor(() => expect(byId(container, VOTE_MARKER_ID)?.textContent).toBe('round-2'));
    expect(sessionStorage.getItem(SESSION_TOKEN_KEY)).toBe('tok-0000000000000016');
    expect(sessionStorage.getItem(JUDGE_SESSION_TOKEN_KEY)).toBe('tok-judge-kept');
  });

  it.each([SESSION_TOKEN_KEY, JUDGE_SESSION_TOKEN_KEY])(
    'shows the form with the link code instead of resuming a stored session in %s',
    async (key) => {
      stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000017')));
      sessionStorage.setItem(key, 'tok-old-seat');
      const { container, findByLabelText, history } = renderJoin('?code=spare-code&round=round-3');
      const field = (await findByLabelText('Invitation code')) as HTMLInputElement;
      expect(field.value).toBe('spare-code');
      await waitFor(() => expect(history.location.search).toBe(''));
      expect(history.location.pathname).toBe('/join');
      expect(byId(container, VOTE_MARKER_ID)).toBeNull();
      expect(byId(container, PRACTICE_MARKER_ID)).toBeNull();
      expect((globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
      expect(sessionStorage.getItem(key)).toBe('tok-old-seat');
    },
  );

  it('redeems the link code over an expired stored seat and stores the new seat', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000018')));
    sessionStorage.setItem(SESSION_TOKEN_KEY, 'tok-old-seat');
    const { container, findByLabelText } = renderJoin('?code=spare-code&round=round-3');
    await findByLabelText('Invitation code');
    fireEvent.click(byId(container, IDS.submit) as HTMLElement);
    await waitFor(() => expect(byId(container, VOTE_MARKER_ID)?.textContent).toBe('round-3'));
    expect(sessionStorage.getItem(SESSION_TOKEN_KEY)).toBe('tok-0000000000000018');
    const call = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(call[1].body).toBe(JSON.stringify({ invitationCode: 'spare-code' }));
  });

  it.each([null, 'voter'] as const)('skips redeem and goes to vote for a stored role of %s', async (role) => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000006')));
    sessionStorage.setItem(SESSION_TOKEN_KEY, 'tok-stored');
    if (role !== null) sessionStorage.setItem(SESSION_ROLE_KEY, role);
    const { container } = renderJoin('?round=round-3');
    await waitFor(() => expect(byId(container, VOTE_MARKER_ID)?.textContent).toBe('round-3'));
    expect((globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
  });

  it('skips redeem and goes to practice for a stored judge session', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000007')));
    sessionStorage.setItem(JUDGE_SESSION_TOKEN_KEY, 'tok-stored');
    const { container } = renderJoin('?round=round-5');
    await waitFor(() => expect(byId(container, PRACTICE_MARKER_ID)?.textContent).toBe('round-5'));
    expect((globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
  });

  it('shows the code field for a stored session with no round', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000008')));
    sessionStorage.setItem(SESSION_TOKEN_KEY, 'tok-stored');
    const { findByLabelText } = renderJoin();
    expect(await findByLabelText('Invitation code')).not.toBeNull();
  });
});

describe('Join_Screen continue link', () => {
  it('shows a Continue voting link to the round with a stored voter session and a round', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000041')));
    sessionStorage.setItem(SESSION_TOKEN_KEY, 'tok-stored');
    const { container, findByLabelText } = renderJoin('?code=used-code&round=round-7');
    await findByLabelText('Invitation code');
    const link = byId(container, IDS.continueLink) as HTMLAnchorElement;
    expect(link.textContent).toBe('Continue voting');
    expect(link.getAttribute('href')).toBe('/vote/round-7');
  });

  it('links to the home page with a stored voter session and no round', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000042')));
    sessionStorage.setItem(SESSION_TOKEN_KEY, 'tok-stored');
    const { container, findByLabelText } = renderJoin();
    await findByLabelText('Invitation code');
    expect(byId(container, IDS.continueLink)?.getAttribute('href')).toBe('/');
  });

  it('shows no link without a stored voter session', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000043')));
    const { container, findByLabelText } = renderJoin('?code=abc-123&round=round-7');
    await findByLabelText('Invitation code');
    expect(byId(container, IDS.continueLink)).toBeNull();
  });
});

describe('Join_Screen', () => {
  it('has a labelled code field, one submit control and the Halloween line above the field', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000001')));
    const { container, findByLabelText } = renderJoin();
    const field = (await findByLabelText('Invitation code')) as HTMLInputElement;
    expect(field.tagName).toBe('INPUT');
    expect(container.querySelectorAll('button')).toHaveLength(1);
    expect(container.querySelector('button')?.getAttribute('type')).toBe('submit');
    const line = byId(container, IDS.halloween) as HTMLElement;
    expect(line.textContent).toBe(JOIN_HALLOWEEN_TEXT);
    expect(line.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.textContent).not.toMatch(capitalisedBrandPattern());
  });

  it('does not submit on its own when a code is in the address', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000001')));
    const { findByLabelText, history } = renderJoin('?code=abc-123&round=r1');
    const field = (await findByLabelText('Invitation code')) as HTMLInputElement;
    expect(field.value).toBe('abc-123');
    await waitFor(() => expect(history.location.search).toBe(''));
    expect((globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
    expect(sessionStorage.getItem(SESSION_TOKEN_KEY)).toBeNull();
  });

  it.each(['0e0', '-0', 'true'])('fills the field with %s unchanged', async (value) => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000001')));
    const { findByLabelText } = renderJoin(`?code=${value}`);
    const field = (await findByLabelText('Invitation code')) as HTMLInputElement;
    expect(field.value).toBe(value);
  });

  it('sends only invitationCode, stores the token and goes to the vote route for the round', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000002')));
    const { container, findByLabelText } = renderJoin('?code=abc-123&round=round-9');
    await findByLabelText('Invitation code');
    fireEvent.click(byId(container, IDS.submit) as HTMLElement);
    await waitFor(() => expect(byId(container, VOTE_MARKER_ID)?.textContent).toBe('round-9'));
    expect(sessionStorage.getItem(SESSION_TOKEN_KEY)).toBe('tok-0000000000000002');
    const call = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(call[1].body).toBe(JSON.stringify({ invitationCode: 'abc-123' }));
  });

  it('stores the token and offers a link home when no round is known', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000003')));
    const { container, findByLabelText } = renderJoin('?code=abc-123');
    await findByLabelText('Invitation code');
    fireEvent.click(byId(container, IDS.submit) as HTMLElement);
    await waitFor(() => expect(byId(container, IDS.noRound)).not.toBeNull());
    expect(sessionStorage.getItem(SESSION_TOKEN_KEY)).toBe('tok-0000000000000003');
    expect(byId(container, IDS.homeLink)?.getAttribute('href')).toBe('/');
  });

  it('shows the Error_Panel on failure and keeps the field editable', async () => {
    stubRedeemResponse(404, JSON.stringify(buildProblem('not-found', 'req-join-err', {})), 'application/problem+json');
    const { container, findByLabelText } = renderJoin('?code=nope-code&round=r1');
    const field = (await findByLabelText('Invitation code')) as HTMLInputElement;
    fireEvent.click(byId(container, IDS.submit) as HTMLElement);
    await waitFor(() => expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).not.toBeNull());
    expect(field.disabled).toBe(false);
    expect(field.readOnly).toBe(false);
    fireEvent.change(field, { target: { value: 'again' } });
    expect(field.value).toBe('again');
    expect(sessionStorage.getItem(SESSION_TOKEN_KEY)).toBeNull();
  });
});
