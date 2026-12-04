// @vitest-environment jsdom
import { cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ERROR_PANEL_TEST_IDS, VOTE_LABELS, getSessionToken } from '../src/index.ts';
import { buildProblem } from './fixtures/problems.ts';
import {
  FakeServer,
  JOIN_MARKER_ID,
  ROUND_ID,
  SAMPLE_PAIR,
  SEAT_DONE_MARKER_ID,
  WAIT,
  json,
  pairBody,
  renderVote,
  seatBody,
  seatDoneBody,
  stateOf,
  voteConfig,
} from './fixtures/renderVote.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

function byId(container: HTMLElement, id: string): HTMLElement | null {
  return container.querySelector(`[data-testid="${id}"]`);
}

describe('Vote_Screen', () => {
  it('navigates to the Seat done route when next-pair answers seat-done', async () => {
    const server = new FakeServer().push('seat', json(200, seatBody())).push('nextPair', json(200, seatDoneBody()));
    server.install();
    const { container } = renderVote(voteConfig('text'));
    await waitFor(() => expect(byId(container, SEAT_DONE_MARKER_ID)?.textContent).toBe(ROUND_ID), WAIT);
    expect(server.unexpected).toEqual([]);
  });

  it('offers left, right and tie buttons with visible text labels', async () => {
    new FakeServer().push('seat', json(200, seatBody())).push('nextPair', json(200, pairBody(SAMPLE_PAIR))).install();
    const { container } = renderVote(voteConfig('text'));
    await waitFor(() => expect(stateOf(container)).toBe('pair-ready'), WAIT);
    const group = within(container).getByRole('group', { name: 'Your choice' });
    const buttons = within(group).getAllByRole('button');
    expect(buttons.map((b) => b.textContent?.replace(/[12T]$/, ''))).toEqual([
      VOTE_LABELS.left,
      VOTE_LABELS.right,
      VOTE_LABELS.tie,
    ]);
    for (const [index, name] of [VOTE_LABELS.left, VOTE_LABELS.right, VOTE_LABELS.tie].entries()) {
      expect(buttons[index]).toBe(within(group).getByRole('button', { name }));
      expect(buttons[index]?.getAttribute('data-variant')).toBe('secondary');
    }
  });

  it('renders both outputs in sandboxed iframes for the html kind', async () => {
    new FakeServer().push('seat', json(200, seatBody())).push('nextPair', json(200, pairBody(SAMPLE_PAIR))).install();
    const { container } = renderVote(voteConfig('html'));
    await waitFor(() => expect(stateOf(container)).toBe('pair-ready'), WAIT);
    const a = byId(container, 'vote-option-a');
    const b = byId(container, 'vote-option-b');
    expect(a?.tagName).toBe('IFRAME');
    expect(b?.tagName).toBe('IFRAME');
    expect(a?.getAttribute('srcdoc')).toBe(SAMPLE_PAIR.leftOutput);
    expect(b?.getAttribute('srcdoc')).toBe(SAMPLE_PAIR.rightOutput);
    expect(container.querySelector('pre')).toBeNull();
  });

  it('renders both outputs as pre text for the text kind', async () => {
    new FakeServer().push('seat', json(200, seatBody())).push('nextPair', json(200, pairBody(SAMPLE_PAIR))).install();
    const { container } = renderVote(voteConfig('text'));
    await waitFor(() => expect(stateOf(container)).toBe('pair-ready'), WAIT);
    expect(byId(container, 'vote-option-a')?.tagName).toBe('PRE');
    expect(byId(container, 'vote-option-a')?.textContent).toBe(SAMPLE_PAIR.leftOutput);
    expect(byId(container, 'vote-option-b')?.textContent).toBe(SAMPLE_PAIR.rightOutput);
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('on a 401 clears the session, shows Error_Panel without retry and links to Join', async () => {
    const problem = buildProblem('unauthorized', 'req-401-0001', {});
    new FakeServer().push('seat', json(401, problem, 'application/problem+json')).install();
    const { container } = renderVote(voteConfig('text'));
    await waitFor(() => expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).not.toBeNull(), WAIT);
    expect(getSessionToken()).toBeNull();
    expect(byId(container, ERROR_PANEL_TEST_IDS.retry)).toBeNull();
    fireEvent.click(within(container).getByRole('link', { name: VOTE_LABELS.join }));
    await waitFor(() => expect(byId(container, JOIN_MARKER_ID)).not.toBeNull(), WAIT);
  });
});
