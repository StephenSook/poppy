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
  VERDICT_RULE_TEXT,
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
    ['practice-output-left-1', 'Workflow', 'Plain model'],
    ['practice-output-right-1', 'Plain model', 'Workflow'],
  ])('keeps both panes after the vote, workflow id %s labelled %s | %s', async (workflowOutputId, a, b) => {
    const server = new PracticeServer().push('ballots', json(200, practiceBallotBody(workflowOutputId)));
    const { container } = await toPair(server);
    fireEvent.click(byId(container, 'practice-choice-tie') as HTMLElement);
    await waitFor(() => expect(practiceState(container)).toBe('reveal-shown'), PRACTICE_WAIT);
    const paneA = byId(container, 'practice-option-a') as HTMLElement;
    const paneB = byId(container, 'practice-option-b') as HTMLElement;
    expect(paneA.textContent).toBe(SAMPLE_PRACTICE_PAIR.leftOutput);
    expect(paneB.textContent).toBe(SAMPLE_PRACTICE_PAIR.rightOutput);
    expect(paneA.closest('figure')?.querySelector('figcaption')?.textContent).toBe(a);
    expect(paneB.closest('figure')?.querySelector('figcaption')?.textContent).toBe(b);
    expect(server.unexpected).toEqual([]);
  });

  it('says the reveal could not be read when the workflow id matches neither side', async () => {
    const server = new PracticeServer().push('ballots', json(200, practiceBallotBody('practice-output-other-1')));
    const { container } = await toPair(server);
    fireEvent.click(byId(container, 'practice-choice-tie') as HTMLElement);
    await waitFor(() => expect(practiceState(container)).toBe('reveal-shown'), PRACTICE_WAIT);
    expect(byId(container, 'practice-reveal')?.textContent).toContain(PRACTICE_LABELS.unreadable);
    expect(byId(container, 'practice-option-a')?.closest('figure')?.querySelector('figcaption')?.textContent).toBe('Left');
  });

  it.each([
    ['left', 'practice-output-left-1', 'You picked the workflow.'],
    ['left', 'practice-output-right-1', 'You picked the plain model.'],
    ['right', 'practice-output-right-1', 'You picked the workflow.'],
    ['right', 'practice-output-left-1', 'You picked the plain model.'],
    ['tie', 'practice-output-left-1', 'You called it a tie.'],
  ] as const)('after choosing %s with workflow %s says "%s"', async (choice, workflowOutputId, text) => {
    const server = new PracticeServer().push('ballots', json(200, practiceBallotBody(workflowOutputId)));
    const { container } = await toPair(server);
    fireEvent.click(byId(container, `practice-choice-${choice}`) as HTMLElement);
    await waitFor(() => expect(practiceState(container)).toBe('reveal-shown'), PRACTICE_WAIT);
    expect(byId(container, 'practice-picked')?.textContent).toBe(text);
    expect(server.unexpected).toEqual([]);
  });

  it('keeps Next practice pair as the one primary action after the vote', async () => {
    const server = new PracticeServer().push('ballots', json(200, practiceBallotBody('practice-output-left-1')));
    const { container } = await toPair(server);
    fireEvent.click(byId(container, 'practice-choice-left') as HTMLElement);
    await waitFor(() => expect(practiceState(container)).toBe('reveal-shown'), PRACTICE_WAIT);
    const buttons = within(container).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('data-testid'))).toEqual(['practice-next']);
    expect(byId(container, 'practice-next')?.textContent).toBe(PRACTICE_LABELS.next);
  });

  it('shows the verdict rule line on the practice screen, short and without digits', async () => {
    const { container } = await toPair(new PracticeServer());
    const line = byId(container, 'practice-verdict-rule')?.textContent ?? '';
    expect(line).toBe(VERDICT_RULE_TEXT);
    expect(line.split(/[.!?]\s/).length).toBeLessThanOrEqual(2);
    expect(line).not.toMatch(/\d/);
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
