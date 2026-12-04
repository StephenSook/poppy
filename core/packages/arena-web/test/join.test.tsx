// @vitest-environment jsdom
import { cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ERROR_PANEL_TEST_IDS, JOIN_HALLOWEEN_TEXT, JOIN_TEST_IDS as IDS, SESSION_TOKEN_KEY } from '../src/index.ts';
import { capitalisedBrandPattern } from './fixtures/brandCase.ts';
import { buildProblem } from './fixtures/problems.ts';
import { VOTE_MARKER_ID, redeemBody, renderJoin, stubRedeemResponse } from './fixtures/renderJoin.tsx';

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
