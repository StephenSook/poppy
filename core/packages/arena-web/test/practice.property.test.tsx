// @vitest-environment jsdom
import { act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ERROR_PANEL_TEST_IDS,
  PRACTICE_NEVER_COUNTS_TEXT,
  PRACTICE_SEEN_EVERY_PAIR_TEXT,
  choiceForKey,
  getJudgeSessionToken,
  getSessionRole,
  getSessionToken,
  setSessionRole,
  setSessionToken,
} from '../src/index.ts';
import { buildProblem, practiceBallotProblemArb } from './fixtures/problems.ts';
import {
  PRACTICE_WAIT,
  PracticeServer,
  exhaustedBody,
  json,
  notFoundBody,
  parseBallotBody,
  practiceBallotBody,
  practiceConfig,
  practicePairBody,
  practiceState,
  pressPracticeKey,
  renderPractice,
  type PracticePair,
} from './fixtures/renderPractice.tsx';

const RUNS = { numRuns: 100 } as const;
const SLOW = 180_000;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

function byId(container: HTMLElement, id: string): HTMLElement | null {
  return container.querySelector(`[data-testid="${id}"]`);
}

const textArb = fc.string({ minLength: 1, maxLength: 30 });
const idArb = fc.string({ minLength: 1, maxLength: 20 });
const pairArb: fc.Arbitrary<PracticePair> = fc
  .record({
    pairId: idArb,
    ballotToken: idArb,
    leftOutput: textArb,
    rightOutput: textArb,
    leftOutputId: idArb,
    rightOutputId: idArb,
  })
  .filter((p) => p.leftOutputId !== p.rightOutputId);
const choiceArb = fc.constantFrom('left', 'right', 'tie' as const);

/** Runs one scenario in a fresh render and always cleans up after it. */
async function scenario(run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    sessionStorage.clear();
  }
}

async function toPair(server: PracticeServer, pair: PracticePair) {
  server.push('nextPair', json(200, practicePairBody(pair)));
  server.install();
  const view = renderPractice(practiceConfig('text'));
  await waitFor(() => expect(practiceState(view.container)).toBe('pair-ready'), PRACTICE_WAIT);
  return view;
}

const flush = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

describe('Practice_Screen properties', () => {
  // Feature: judge-door, Property 10
  it('Feature: judge-door, Property 10: both sides render under Left and Right', async () => {
    await fc.assert(
      fc.asyncProperty(pairArb, async (pair) => {
        await scenario(async () => {
          const { container } = await toPair(new PracticeServer(), pair);
          expect(byId(container, 'practice-option-a')?.textContent).toBe(pair.leftOutput);
          expect(byId(container, 'practice-option-b')?.textContent).toBe(pair.rightOutput);
          const captions = [...container.querySelectorAll('figcaption')].map((c) => c.textContent);
          expect(captions).toEqual(['Left', 'Right']);
        });
      }),
      RUNS,
    );
  }, SLOW);

  // Feature: judge-door, Property 12
  it('Feature: judge-door, Property 12: keys match the pure mapping', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom('1', '2', 't', 'T'), fc.boolean(), async (key, editable) => {
        await scenario(async () => {
          const server = new PracticeServer().push('ballots', json(200, practiceBallotBody('w-1')));
          const { container } = await toPair(server, {
            pairId: 'p1',
            ballotToken: 'b1',
            leftOutput: 'l',
            rightOutput: 'r',
            leftOutputId: 'lid',
            rightOutputId: 'rid',
          });
          let target: Element = document.body;
          if (editable) {
            const input = document.createElement('input');
            container.appendChild(input);
            input.focus();
            target = input;
          }
          target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
          const expected = choiceForKey(key, editable);
          if (expected === null) {
            await flush();
            expect(server.callsTo('ballots')).toHaveLength(0);
          } else {
            await waitFor(() => expect(server.callsTo('ballots')).toHaveLength(1), PRACTICE_WAIT);
            expect((server.callsTo('ballots')[0]?.body as { choice: string }).choice).toBe(expected);
          }
        });
      }),
      RUNS,
    );
  }, SLOW);

  // Feature: judge-door, Property 13
  it('Feature: judge-door, Property 13: ballot body has three fields and no idempotency header', async () => {
    await fc.assert(
      fc.asyncProperty(pairArb, choiceArb, async (pair, choice) => {
        await scenario(async () => {
          const server = new PracticeServer().push('ballots', json(200, practiceBallotBody('w-1')));
          const { container } = await toPair(server, pair);
          fireEvent.click(byId(container, `practice-choice-${choice}`) as HTMLElement);
          await waitFor(() => expect(server.callsTo('ballots')).toHaveLength(1), PRACTICE_WAIT);
          const call = server.callsTo('ballots')[0];
          const body = call?.body as Record<string, unknown>;
          expect(Object.keys(body).sort()).toEqual(['ballotToken', 'choice', 'pairId']);
          expect(parseBallotBody(body)).toEqual({
            pairId: pair.pairId,
            ballotToken: pair.ballotToken,
            choice,
          });
          expect(call?.headers['idempotency-key']).toBeUndefined();
        });
      }),
      RUNS,
    );
  }, SLOW);

  // Feature: judge-door, Property 14
  it('Feature: judge-door, Property 14: an in-flight ballot absorbs repeated choices', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.constantFrom('1', '2', 't'), { minLength: 1, maxLength: 5 }), async (keys) => {
        await scenario(async () => {
          const server = new PracticeServer();
          const release = server.hold('ballots');
          const { container } = await toPair(server, {
            pairId: 'p1',
            ballotToken: 'b1',
            leftOutput: 'l',
            rightOutput: 'r',
            leftOutputId: 'lid',
            rightOutputId: 'rid',
          });
          for (const key of keys) pressPracticeKey(key);
          await waitFor(() => expect(practiceState(container)).toBe('submitting'), PRACTICE_WAIT);
          for (const key of keys) pressPracticeKey(key);
          await flush();
          expect(server.callsTo('ballots')).toHaveLength(1);
          release(json(200, practiceBallotBody('w-1')));
        });
      }),
      RUNS,
    );
  }, SLOW);

  // Feature: judge-door, Property 15
  it('Feature: judge-door, Property 15: the disclaimer shows on pair, submitting and reveal', async () => {
    await fc.assert(
      fc.asyncProperty(pairArb, async (pair) => {
        await scenario(async () => {
          const server = new PracticeServer();
          const release = server.hold('ballots');
          const { container } = await toPair(server, pair);
          expect(container.textContent).toContain(PRACTICE_NEVER_COUNTS_TEXT);
          fireEvent.click(byId(container, 'practice-choice-left') as HTMLElement);
          await waitFor(() => expect(practiceState(container)).toBe('submitting'), PRACTICE_WAIT);
          expect(container.textContent).toContain(PRACTICE_NEVER_COUNTS_TEXT);
          release(json(200, practiceBallotBody(pair.leftOutputId)));
          await waitFor(() => expect(practiceState(container)).toBe('reveal-shown'), PRACTICE_WAIT);
          expect(container.textContent).toContain(PRACTICE_NEVER_COUNTS_TEXT);
        });
      }),
      RUNS,
    );
  }, SLOW);

  // Feature: judge-door, Property 16
  it('Feature: judge-door, Property 16: a failed ballot retries with the same body', async () => {
    const retryable = practiceBallotProblemArb.filter((p) => (p as { status: number }).status !== 401);
    await fc.assert(
      fc.asyncProperty(pairArb, choiceArb, retryable, async (pair, choice, problem) => {
        await scenario(async () => {
          const status = (problem as { status: number }).status;
          const server = new PracticeServer().push(
            'ballots',
            json(status, problem, 'application/problem+json'),
            json(200, practiceBallotBody(pair.rightOutputId)),
          );
          const { container } = await toPair(server, pair);
          fireEvent.click(byId(container, `practice-choice-${choice}`) as HTMLElement);
          await waitFor(() => expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).not.toBeNull(), PRACTICE_WAIT);
          expect(byId(container, ERROR_PANEL_TEST_IDS.title)?.textContent).toBe((problem as { title: string }).title);
          fireEvent.click(byId(container, ERROR_PANEL_TEST_IDS.retry) as HTMLElement);
          await waitFor(() => expect(server.callsTo('ballots')).toHaveLength(2), PRACTICE_WAIT);
          const [first, second] = server.callsTo('ballots');
          expect(second?.body).toEqual(first?.body);
          expect((second?.body as { ballotToken: string }).ballotToken).toBe(pair.ballotToken);
        });
      }),
      RUNS,
    );
  }, SLOW);

  // Feature: judge-door, Property 17
  it('Feature: judge-door, Property 17: a 401 clears the session and offers the door', async () => {
    await fc.assert(
      fc.asyncProperty(fc.boolean(), idArb, async (onBallot, requestId) => {
        await scenario(async () => {
          const problem = buildProblem('unauthorized', requestId, {});
          const unauthorized = json(401, problem, 'application/problem+json');
          const server = new PracticeServer();
          setSessionToken('voter-token-kept');
          setSessionRole('voter');
          let container: HTMLElement;
          if (onBallot) {
            server.push('ballots', unauthorized);
            ({ container } = await toPair(server, {
              pairId: 'p1',
              ballotToken: 'b1',
              leftOutput: 'l',
              rightOutput: 'r',
              leftOutputId: 'lid',
              rightOutputId: 'rid',
            }));
            fireEvent.click(byId(container, 'practice-choice-tie') as HTMLElement);
          } else {
            server.push('nextPair', unauthorized).install();
            ({ container } = renderPractice(practiceConfig('text')));
          }
          await waitFor(() => expect(byId(container, 'practice-door-link')).not.toBeNull(), PRACTICE_WAIT);
          expect(getJudgeSessionToken()).toBeNull();
          // A 401 on practice ends only the judge session; the voter session stays.
          expect(getSessionToken()).toBe('voter-token-kept');
          expect(getSessionRole()).toBe('voter');
        });
      }),
      RUNS,
    );
  }, SLOW);

  // Feature: judge-door, Property 20
  it('Feature: judge-door, Property 20: the workflow side follows only the id comparison', async () => {
    await fc.assert(
      fc.asyncProperty(pairArb, fc.oneof(idArb, fc.constant('L'), fc.constant('R')), async (pair, picked) => {
        await scenario(async () => {
          const workflowOutputId =
            picked === 'L' ? pair.leftOutputId : picked === 'R' ? pair.rightOutputId : picked;
          const server = new PracticeServer().push('ballots', json(200, practiceBallotBody(workflowOutputId)));
          const { container } = await toPair(server, pair);
          fireEvent.click(byId(container, 'practice-choice-left') as HTMLElement);
          await waitFor(() => expect(practiceState(container)).toBe('reveal-shown'), PRACTICE_WAIT);
          const text = byId(container, 'practice-reveal')?.textContent ?? '';
          const caption = (id: string) =>
            byId(container, id)?.closest('figure')?.querySelector('figcaption')?.textContent ?? '';
          const left = caption('practice-option-a') === 'Workflow';
          const right = caption('practice-option-b') === 'Workflow';
          expect(left).toBe(workflowOutputId === pair.leftOutputId);
          expect(right).toBe(workflowOutputId === pair.rightOutputId && workflowOutputId !== pair.leftOutputId);
          if (!left && !right) expect(text).toContain('could not be read');
        });
      }),
      RUNS,
    );
  }, SLOW);

  // Feature: judge-door, Property 23
  it('Feature: judge-door, Property 23: next practice pair resets and asks again', async () => {
    await fc.assert(
      fc.asyncProperty(pairArb, async (pair) => {
        await scenario(async () => {
          const server = new PracticeServer().push('ballots', json(200, practiceBallotBody(pair.leftOutputId)));
          const { container } = await toPair(server, pair);
          const release = server.hold('nextPair');
          fireEvent.click(byId(container, 'practice-choice-left') as HTMLElement);
          await waitFor(() => expect(practiceState(container)).toBe('reveal-shown'), PRACTICE_WAIT);
          fireEvent.click(byId(container, 'practice-next') as HTMLElement);
          await waitFor(() => expect(server.callsTo('nextPair')).toHaveLength(2), PRACTICE_WAIT);
          expect(practiceState(container)).toBe('loading');
          expect(byId(container, 'practice-reveal')).toBeNull();
          expect(byId(container, 'practice-option-a')).toBeNull();
          release(json(404, exhaustedBody(), 'application/problem+json'));
        });
      }),
      RUNS,
    );
  }, SLOW);

  // Feature: judge-door, Property 24
  it('Feature: judge-door, Property 24: any other 404 renders its own text', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 60 }).filter((s) => s !== PRACTICE_SEEN_EVERY_PAIR_TEXT),
        async (detail) => {
          await scenario(async () => {
            new PracticeServer().push('nextPair', json(404, notFoundBody(detail), 'application/problem+json')).install();
            const { container } = renderPractice(practiceConfig('text'));
            await waitFor(() => expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).not.toBeNull(), PRACTICE_WAIT);
            expect(byId(container, ERROR_PANEL_TEST_IDS.detail)?.textContent).toBe(detail);
            expect(byId(container, 'practice-exhausted')).toBeNull();
          });
        },
      ),
      RUNS,
    );
  }, SLOW);

  // Feature: judge-door, Property 25
  it('Feature: judge-door, Property 25: no verdict outcome word in screen text', async () => {
    await fc.assert(
      fc.asyncProperty(pairArb, fc.boolean(), async (pair, revealed) => {
        await scenario(async () => {
          const server = new PracticeServer().push('ballots', json(200, practiceBallotBody(pair.leftOutputId)));
          const { container } = await toPair(server, pair);
          if (revealed) {
            fireEvent.click(byId(container, 'practice-choice-left') as HTMLElement);
            await waitFor(() => expect(practiceState(container)).toBe('reveal-shown'), PRACTICE_WAIT);
          }
          // The outputs are content, not screen text.
          for (const id of ['practice-option-a', 'practice-option-b']) byId(container, id)?.remove();
          expect((container.textContent ?? '').toLowerCase()).not.toMatch(/win|loss|listed|score/);
        });
      }),
      RUNS,
    );
  }, SLOW);

  // Feature: judge-door, Property 32
  it('Feature: judge-door, Property 32: the heading takes focus after each content swap', async () => {
    await fc.assert(
      fc.asyncProperty(pairArb, fc.constantFrom('pair', 'reveal', 'exhausted', 'error'), async (pair, where) => {
        await scenario(async () => {
          const server = new PracticeServer();
          let container: HTMLElement;
          if (where === 'exhausted') {
            server.push('nextPair', json(404, exhaustedBody(), 'application/problem+json')).install();
            ({ container } = renderPractice(practiceConfig('text')));
            await waitFor(() => expect(byId(container, 'practice-exhausted')).not.toBeNull(), PRACTICE_WAIT);
          } else {
            server.push(
              'ballots',
              where === 'error'
                ? json(500, buildProblem('internal-error', 'req-500-1', {}), 'application/problem+json')
                : json(200, practiceBallotBody(pair.leftOutputId)),
            );
            ({ container } = await toPair(server, pair));
            if (where !== 'pair') {
              (container.querySelector('h1') as HTMLElement).blur();
              fireEvent.click(byId(container, 'practice-choice-left') as HTMLElement);
              await waitFor(
                () => expect(practiceState(container)).toBe(where === 'error' ? 'error' : 'reveal-shown'),
                PRACTICE_WAIT,
              );
            }
          }
          await waitFor(() => expect(document.activeElement).toBe(container.querySelector('h1')), PRACTICE_WAIT);
        });
      }),
      RUNS,
    );
  }, SLOW);

  // Feature: judge-door, Property 33
  it('Feature: judge-door, Property 33: announced conditions carry a live region', async () => {
    await fc.assert(
      fc.asyncProperty(pairArb, fc.constantFrom('reveal', 'exhausted', 'error'), async (pair, which) => {
        await scenario(async () => {
          const server = new PracticeServer();
          let container: HTMLElement;
          if (which === 'exhausted') {
            server.push('nextPair', json(404, exhaustedBody(), 'application/problem+json')).install();
            ({ container } = renderPractice(practiceConfig('text')));
            await waitFor(() => expect(byId(container, 'practice-exhausted')).not.toBeNull(), PRACTICE_WAIT);
            expect(byId(container, 'practice-exhausted')?.getAttribute('role')).toBe('status');
            return;
          }
          server.push(
            'ballots',
            which === 'error'
              ? json(500, buildProblem('internal-error', 'req-500-1', {}), 'application/problem+json')
              : json(200, practiceBallotBody(pair.leftOutputId)),
          );
          ({ container } = await toPair(server, pair));
          fireEvent.click(byId(container, 'practice-choice-left') as HTMLElement);
          const id = which === 'error' ? ERROR_PANEL_TEST_IDS.panel : 'practice-reveal';
          await waitFor(() => expect(byId(container, id)).not.toBeNull(), PRACTICE_WAIT);
          expect(byId(container, id)?.getAttribute('role')).toBe(which === 'error' ? 'alert' : 'status');
        });
      }),
      RUNS,
    );
  }, SLOW);
});
