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
  progressBody,
  recordedBody,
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
    const labels = [VOTE_LABELS.left, VOTE_LABELS.right, VOTE_LABELS.tie];
    const hints = ['1', '2', 'T'];
    const shortcuts = ['1', '2', 't'];
    expect(labels).toEqual(['Left', 'Right', 'Tie']);
    expect(buttons).toHaveLength(3);
    for (const [index, name] of labels.entries()) {
      const button = buttons[index] as HTMLElement;
      expect(button).toBe(within(group).getByRole('button', { name }));
      expect(button.getAttribute('data-variant')).toBe('secondary');
      expect(button.getAttribute('aria-keyshortcuts')).toBe(shortcuts[index]);
      const kbd = button.querySelector('kbd');
      expect(kbd?.getAttribute('aria-hidden')).toBe('true');
      expect(kbd?.textContent).toBe(hints[index]);
      expect(kbd?.parentElement).toBe(button);
      expect(button.firstChild?.nodeType).toBe(Node.TEXT_NODE);
      expect(button.firstChild?.nodeValue).toBe(name);
    }
  });

  it('labels the panes bare Left and Right, with no key number in the caption or frame title', async () => {
    new FakeServer().push('seat', json(200, seatBody())).push('nextPair', json(200, pairBody(SAMPLE_PAIR))).install();
    const { container } = renderVote(voteConfig('html'));
    await waitFor(() => expect(stateOf(container)).toBe('pair-ready'), WAIT);
    expect([...container.querySelectorAll('figcaption')].map((el) => el.textContent)).toEqual(['Left', 'Right']);
    expect([...container.querySelectorAll('iframe')].map((el) => el.getAttribute('title'))).toEqual([
      'Left output',
      'Right output',
    ]);
  });

  it('shows Next pair, never Finish, while ballots remain', async () => {
    const server = new FakeServer()
      .push('seat', json(200, seatBody()))
      .push('nextPair', json(200, pairBody(SAMPLE_PAIR)))
      .push('ballots', json(200, recordedBody()))
      .push('progress', json(200, progressBody(1, 4)));
    server.install();
    const { container } = renderVote(voteConfig('text'));
    await waitFor(() => expect(stateOf(container)).toBe('pair-ready'), WAIT);
    fireEvent.click(within(container).getByRole('button', { name: VOTE_LABELS.left }));
    await waitFor(() => expect(byId(container, 'seat-progress-count')?.textContent).toBe('1 of 4'), WAIT);
    expect(within(container).getByRole('button', { name: VOTE_LABELS.next })).toBeTruthy();
    expect(within(container).queryByRole('button', { name: VOTE_LABELS.finish })).toBeNull();
  });

  it('shows Finish after the last ballot and goes to Seat done without asking for another pair', async () => {
    const server = new FakeServer()
      .push('seat', json(200, seatBody()))
      .push('nextPair', json(200, pairBody(SAMPLE_PAIR)))
      .push('ballots', json(200, recordedBody()))
      .push('progress', json(200, progressBody(4, 4)));
    server.install();
    const { container } = renderVote(voteConfig('text'));
    await waitFor(() => expect(stateOf(container)).toBe('pair-ready'), WAIT);
    fireEvent.click(within(container).getByRole('button', { name: VOTE_LABELS.right }));
    await waitFor(() => expect(byId(container, 'seat-progress-count')?.textContent).toBe('4 of 4'), WAIT);
    expect(VOTE_LABELS.finish).toBe('Finish');
    expect(within(container).queryByRole('button', { name: VOTE_LABELS.next })).toBeNull();
    fireEvent.click(within(container).getByRole('button', { name: VOTE_LABELS.finish }));
    await waitFor(() => expect(byId(container, SEAT_DONE_MARKER_ID)?.textContent).toBe(ROUND_ID), WAIT);
    expect(server.callsTo('nextPair')).toHaveLength(1);
    expect(server.unexpected).toEqual([]);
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
