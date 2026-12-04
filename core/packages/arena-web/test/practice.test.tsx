// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ERROR_PANEL_TEST_IDS,
  PRACTICE_LABELS,
  PRACTICE_NEVER_COUNTS_TEXT,
  PRACTICE_SCREEN_STATES,
  PRACTICE_SEEN_EVERY_PAIR_TEXT,
  getSessionRole,
  getSessionToken,
} from '../src/index.ts';
import { buildProblem } from './fixtures/problems.ts';
import {
  HOME_MARKER_ID,
  JUDGE_MARKER_ID,
  PRACTICE_ROUND_ID,
  PRACTICE_WAIT,
  PracticeServer,
  SAMPLE_PRACTICE_PAIR,
  exhaustedBody,
  json,
  notFoundBody,
  parseBallotBody,
  practiceBallotBody,
  practiceConfig,
  practicePairBody,
  practiceState,
  renderPractice,
} from './fixtures/renderPractice.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

function byId(container: HTMLElement, id: string): HTMLElement | null {
  return container.querySelector(`[data-testid="${id}"]`);
}

async function toPair(server: PracticeServer) {
  server.push('nextPair', json(200, practicePairBody(SAMPLE_PRACTICE_PAIR)));
  server.install();
  const view = renderPractice(practiceConfig('text'));
  await waitFor(() => expect(practiceState(view.container)).toBe('pair-ready'), PRACTICE_WAIT);
  return view;
}

describe('Practice_Screen', () => {
  it('keeps exhausted out of the state list', () => {
    expect((PRACTICE_SCREEN_STATES as readonly string[]).includes('exhausted')).toBe(false);
  });

  it('shows two panes under Left and Right and three labelled buttons', async () => {
    const { container } = await toPair(new PracticeServer());
    expect(byId(container, 'practice-option-a')?.textContent).toBe(SAMPLE_PRACTICE_PAIR.leftOutput);
    expect(byId(container, 'practice-option-b')?.textContent).toBe(SAMPLE_PRACTICE_PAIR.rightOutput);
    const group = within(container).getByRole('group', { name: 'Your choice' });
    const buttons = within(group).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-keyshortcuts'))).toEqual(['1', '2', 't']);
    for (const name of ['Left', 'Right', 'Tie']) {
      expect(within(group).getByRole('button', { name })).toBeTruthy();
    }
    expect(within(container).getByText(PRACTICE_NEVER_COUNTS_TEXT)).toBeTruthy();
  });

  it.each([
    ['practice-output-left-1', 'Workflow: Left'],
    ['practice-output-right-1', 'Workflow: Right'],
    ['practice-output-other-1', PRACTICE_LABELS.unreadable],
  ])('reveals %s as "%s"', async (workflowOutputId, text) => {
    const server = new PracticeServer().push('ballots', json(200, practiceBallotBody(workflowOutputId)));
    const { container } = await toPair(server);
    fireEvent.click(byId(container, 'practice-choice-tie') as HTMLElement);
    await waitFor(() => expect(practiceState(container)).toBe('reveal-shown'), PRACTICE_WAIT);
    expect(byId(container, 'practice-reveal')?.textContent).toContain(text);
    expect(byId(container, 'practice-next')?.textContent).toBe('Next practice pair');
    expect(server.unexpected).toEqual([]);
  });

  it('sends the contract ballot body with no Idempotency-Key', async () => {
    const server = new PracticeServer().push('ballots', json(200, practiceBallotBody('x-1')));
    const { container } = await toPair(server);
    fireEvent.click(byId(container, 'practice-choice-right') as HTMLElement);
    await waitFor(() => expect(server.callsTo('ballots')).toHaveLength(1), PRACTICE_WAIT);
    const call = server.callsTo('ballots')[0];
    expect(parseBallotBody(call?.body)).toEqual({
      pairId: SAMPLE_PRACTICE_PAIR.pairId,
      ballotToken: SAMPLE_PRACTICE_PAIR.ballotToken,
      choice: 'right',
    });
    expect(call?.headers['idempotency-key']).toBeUndefined();
  });

  it('shows the end state with a Home link for the exact exhaustion detail', async () => {
    const server = new PracticeServer().push('nextPair', json(404, exhaustedBody(), 'application/problem+json'));
    server.install();
    const { container } = renderPractice(practiceConfig('text'));
    await waitFor(() => expect(within(container).getByText(PRACTICE_SEEN_EVERY_PAIR_TEXT)).toBeTruthy(), PRACTICE_WAIT);
    expect(byId(container, ERROR_PANEL_TEST_IDS.retry)).toBeNull();
    expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).toBeNull();
    fireEvent.click(byId(container, 'practice-home-link') as HTMLElement);
    await waitFor(() => expect(byId(container, HOME_MARKER_ID)).not.toBeNull(), PRACTICE_WAIT);
  });

  it('renders another 404 in the error panel, not the end state', async () => {
    const body = notFoundBody('Some other missing thing.');
    new PracticeServer().push('nextPair', json(404, body, 'application/problem+json')).install();
    const { container } = renderPractice(practiceConfig('text'));
    await waitFor(() => expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).not.toBeNull(), PRACTICE_WAIT);
    expect(byId(container, ERROR_PANEL_TEST_IDS.detail)?.textContent).toBe('Some other missing thing.');
    expect(byId(container, 'practice-exhausted')).toBeNull();
  });

  it('on a 401 clears the session and links to the judge door', async () => {
    const problem = buildProblem('unauthorized', 'req-401-0001', {});
    new PracticeServer().push('nextPair', json(401, problem, 'application/problem+json')).install();
    const { container } = renderPractice(practiceConfig('text'));
    await waitFor(() => expect(byId(container, 'practice-door-link')).not.toBeNull(), PRACTICE_WAIT);
    expect(getSessionToken()).toBeNull();
    expect(getSessionRole()).toBeNull();
    expect(byId(container, ERROR_PANEL_TEST_IDS.retry)).toBeNull();
    fireEvent.click(byId(container, 'practice-door-link') as HTMLElement);
    await waitFor(() => expect(byId(container, JUDGE_MARKER_ID)).not.toBeNull(), PRACTICE_WAIT);
  });

  it('names no verdict outcome in its own string literals', () => {
    const source = readFileSync(
      resolve(import.meta.dirname, '..', 'src', 'screens', 'PracticeScreen.tsx'),
      'utf8',
    );
    const literals = [
      ...[...source.matchAll(/'([^'\n]*)'/g)].map((m) => m[1] ?? ''),
      ...[...source.matchAll(/>\s*([^<>{}\n]+?)\s*</g)].map((m) => m[1] ?? ''),
    ];
    expect(literals.length).toBeGreaterThan(10);
    for (const literal of literals) {
      expect(literal.toLowerCase()).not.toMatch(/win|loss|listed|score/);
    }
  });

  it('uses the practice round id in its calls', async () => {
    const server = new PracticeServer();
    await toPair(server);
    expect(server.callsTo('nextPair')[0]?.path).toBe(`/v1/rounds/${PRACTICE_ROUND_ID}/practice/next-pair`);
  });
});
