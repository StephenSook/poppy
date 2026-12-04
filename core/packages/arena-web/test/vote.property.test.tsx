// @vitest-environment jsdom
import { act, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ERROR_PANEL_TEST_IDS,
  REVEAL_STATES,
  REVEAL_TEST_IDS,
  SEAT_PROGRESS_TEST_IDS,
  VOTE_LABELS,
  VOTE_SCREEN_STATES,
  VOTE_SCREEN_TEST_IDS,
  transition,
  type ArenaEvent,
  type ArenaState,
  type OutputKind,
} from '../src/index.ts';
import { buildProblem } from './fixtures/problems.ts';
import {
  FakeServer,
  ROUND_ID,
  SAMPLE_PAIR,
  SEAT_DONE_MARKER_ID,
  WAIT,
  json,
  pairBody,
  pressKey,
  progressBody,
  recordedBody,
  renderVote,
  seatBody,
  seatDoneBody,
  stateOf,
  voteConfig,
  type PairFixture,
  type Reply,
} from './fixtures/renderVote.tsx';

const RUNS = { numRuns: 100 } as const;
const TEST_TIMEOUT_MS = 300_000;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

/** Ends one property run: unmount, drop the fetch stub and the token. */
function endRun(): void {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
}

function byId(container: HTMLElement, id: string): HTMLElement | null {
  return container.querySelector(`[data-testid="${id}"]`);
}

/** Failure replies that are not 401, so the screen keeps offering retry. Each parses with the contract. */
const failureArb: fc.Arbitrary<Reply> = fc.constantFrom<Reply>(
  json(500, buildProblem('internal-error', 'req-fail-0001', {}), 'application/problem+json'),
  json(429, buildProblem('rate-limited', 'req-fail-0002', { retryAfterSeconds: 3 }), 'application/problem+json'),
  json(503, buildProblem('dependency-unavailable', 'req-fail-0003', { dependency: 'database' }), 'application/problem+json'),
  { status: 502, body: '<html>bad gateway</html>', contentType: 'text/html' },
);

const kindArb = fc.constantFrom<OutputKind>('html', 'text');

const KEY_CHOICE = { '1': 'left', '2': 'right', t: 'tie', T: 'tie' } as const;
type ChoiceKey = keyof typeof KEY_CHOICE;
const keyArb = fc.constantFrom<ChoiceKey>('1', '2', 't', 'T');

function pairFor(index: number): PairFixture {
  return { ...SAMPLE_PAIR, pairId: `pair-${String(index)}`, ballotToken: `ballot-token-${String(index)}` };
}

async function mountAtPairReady(server: FakeServer, pair: PairFixture, kind: OutputKind = 'text') {
  server.push('seat', json(200, seatBody())).push('nextPair', json(200, pairBody(pair)));
  server.install();
  const view = renderVote(voteConfig(kind));
  await waitFor(() => expect(stateOf(view.container)).toBe('pair-ready'), WAIT);
  return view;
}

describe('Feature: vote-ui, Property 6: Idempotency-Key is stable across retries of one claim and fresh per claim', () => {
  // **Validates: Requirements 4.1**
  it(
    'Feature: vote-ui, Property 6: every retry of one mounted claim sends the same key; each mount gets a new key',
    async () => {
      const firstKeys: string[] = [];
      await fc.assert(
        fc.asyncProperty(fc.array(failureArb, { minLength: 0, maxLength: 3 }), async (failures) => {
          try {
            const server = new FakeServer();
            server.push('seat', ...failures, json(200, seatBody())).push('nextPair', json(200, pairBody(SAMPLE_PAIR)));
            server.install();
            const { container } = renderVote(voteConfig('text'));
            for (let i = 1; i <= failures.length; i += 1) {
              await waitFor(() => expect(byId(container, ERROR_PANEL_TEST_IDS.retry)).not.toBeNull(), WAIT);
              expect(stateOf(container)).toBe('loading');
              fireEvent.click(byId(container, ERROR_PANEL_TEST_IDS.retry) as HTMLElement);
              await waitFor(() => expect(server.callsTo('seat')).toHaveLength(i + 1), WAIT);
            }
            await waitFor(() => expect(stateOf(container)).toBe('pair-ready'), WAIT);
            const keys = server.callsTo('seat').map((call) => call.headers['idempotency-key']);
            expect(keys).toHaveLength(failures.length + 1);
            const first = keys[0];
            expect(typeof first).toBe('string');
            expect(first).toMatch(/^[\x21-\x7e]{1,128}$/);
            for (const key of keys) expect(key).toBe(first);
            firstKeys.push(first as string);
            expect(server.unexpected).toEqual([]);
          } finally {
            endRun();
          }
        }),
        RUNS,
      );
      expect(new Set(firstKeys).size).toBe(firstKeys.length);
    },
    TEST_TIMEOUT_MS,
  );
});

const IDENTITY_WORDS = ['arm', 'workflow', 'workflowId', 'creator', 'creatorId', 'model', 'baseline', 'side'];
const identityRe = /\b(arm|workflow|workflowid|creator|creatorid|model|baseline|side)\b/i;

const outputArb = fc.oneof(
  fc.string({ maxLength: 200 }),
  fc
    .array(fc.oneof(fc.constantFrom(...IDENTITY_WORDS), fc.string({ maxLength: 12 })), { maxLength: 12 })
    .map((parts) => parts.join(' ')),
);

describe('Feature: vote-ui, Property 7: Output panes never carry identity, regardless of output content', () => {
  // **Validates: Requirements 4.5**
  it(
    'Feature: vote-ui, Property 7: only "Left" and "Right" label the panes, and no id or identity field is rendered',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          kindArb,
          outputArb,
          outputArb,
          fc.uuid(),
          async (kind, leftOutput, rightOutput, uid) => {
            try {
              const pair: PairFixture = {
                pairId: `pair-${uid}`,
                ballotToken: `token-${uid}`,
                leftOutput,
                rightOutput,
                leftOutputId: `left-${uid}`,
                rightOutputId: `right-${uid}`,
              };
              // The parsed contract body, plus identity fields a leaky server might add.
              const parsed = pairBody(pair) as { pair: Record<string, unknown> } & Record<string, unknown>;
              const leak = {
                arm: `arm-${uid}`,
                workflowId: `wf-${uid}`,
                creatorId: `cr-${uid}`,
                model: `model-${uid}`,
                baseline: true,
                side: `side-${uid}`,
              };
              const leaky = { ...parsed, ...leak, pair: { ...parsed.pair, ...leak } };
              const server = new FakeServer().push('seat', json(200, seatBody())).push('nextPair', json(200, leaky));
              server.install();
              const { container } = renderVote(voteConfig(kind));
              await waitFor(() => expect(stateOf(container)).toBe('pair-ready'), WAIT);

              const captions = [...container.querySelectorAll('figcaption')].map((el) => el.textContent);
              expect(captions).toEqual([VOTE_LABELS.left, VOTE_LABELS.right]);
              expect(captions).toEqual(['Left', 'Right']);

              const html = container.innerHTML;
              for (const secret of [pair.pairId, pair.ballotToken, pair.leftOutputId, pair.rightOutputId, uid]) {
                expect(html).not.toContain(secret);
              }

              // Outside the two output panes, nothing names an identity field.
              const outside = container.cloneNode(true) as HTMLElement;
              for (const el of outside.querySelectorAll('[data-testid="vote-option-a"], [data-testid="vote-option-b"], style')) {
                el.remove();
              }
              expect(outside.textContent ?? '').not.toMatch(identityRe);
              for (const el of outside.querySelectorAll('*')) {
                for (const attr of el.attributes) {
                  expect(attr.name).not.toMatch(/arm|workflow|creator|model|baseline|side/i);
                  expect(attr.value).not.toMatch(identityRe);
                }
              }
            } finally {
              endRun();
            }
          },
        ),
        RUNS,
      );
    },
    TEST_TIMEOUT_MS,
  );
});

type ChoiceEvent = { readonly via: 'key'; readonly key: ChoiceKey } | { readonly via: 'button'; readonly index: 0 | 1 | 2 };
const choiceEventArb: fc.Arbitrary<ChoiceEvent> = fc.oneof(
  keyArb.map((key) => ({ via: 'key', key }) as const),
  fc.constantFrom<0 | 1 | 2>(0, 1, 2).map((index) => ({ via: 'button', index }) as const),
);
const BUTTON_CHOICE = ['left', 'right', 'tie'] as const;
const BUTTON_LABEL = [VOTE_LABELS.left, VOTE_LABELS.right, VOTE_LABELS.tie] as const;

function fire(container: HTMLElement, event: ChoiceEvent): void {
  if (event.via === 'key') {
    pressKey(event.key);
    return;
  }
  const group = within(container).queryByRole('group', { name: 'Your choice' });
  const button = group === null ? null : within(group).queryByRole('button', { name: BUTTON_LABEL[event.index] });
  if (button !== null) fireEvent.click(button);
}

function choiceOf(event: ChoiceEvent): 'left' | 'right' | 'tie' {
  return event.via === 'key' ? KEY_CHOICE[event.key] : BUTTON_CHOICE[event.index];
}

describe('Feature: vote-ui, Property 12: In-flight ballots absorb further choices', () => {
  // **Validates: Requirements 4.11**
  it(
    'Feature: vote-ui, Property 12: exactly one ballot request is sent, carrying the first choice',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          choiceEventArb,
          fc.array(choiceEventArb, { minLength: 1, maxLength: 6 }),
          fc.array(choiceEventArb, { maxLength: 6 }),
          async (first, sameTick, afterRender) => {
            try {
              const server = new FakeServer();
              const { container } = await mountAtPairReady(server, SAMPLE_PAIR);
              const release = server.hold('ballots');
              server.push('progress', json(200, progressBody(1, 4)));
              act(() => {
                fire(container, first);
                for (const event of sameTick) fire(container, event);
              });
              await waitFor(() => expect(stateOf(container)).toBe('submitting'), WAIT);
              for (const event of afterRender) {
                act(() => {
                  fire(container, event);
                });
              }
              expect(server.callsTo('ballots')).toHaveLength(1);
              release(json(200, recordedBody()));
              await waitFor(() => expect(stateOf(container)).toBe('recorded'), WAIT);
              const calls = server.callsTo('ballots');
              expect(calls).toHaveLength(1);
              expect(calls[0]?.body).toStrictEqual({
                pairId: SAMPLE_PAIR.pairId,
                ballotToken: SAMPLE_PAIR.ballotToken,
                choice: choiceOf(first),
              });
            } finally {
              endRun();
            }
          },
        ),
        RUNS,
      );
    },
    TEST_TIMEOUT_MS,
  );
});

describe('Feature: vote-ui, Property 13: Progress label format is exact for any valid counts', () => {
  // **Validates: Requirements 4.12, 9.3**
  it(
    'Feature: vote-ui, Property 13: seat-progress-count reads "{castCount} of {ballotCount}" in the mono font',
    async () => {
      const countsArb = fc
        .tuple(fc.nat({ max: 100_000 }), fc.nat({ max: 100_000 }))
        .map(([a, b]) => ({ castCount: Math.min(a, b), ballotCount: Math.max(a, b) }));
      await fc.assert(
        fc.asyncProperty(countsArb, keyArb, async ({ castCount, ballotCount }, key) => {
          try {
            const server = new FakeServer();
            const { container } = await mountAtPairReady(server, SAMPLE_PAIR);
            server.push('ballots', json(200, recordedBody())).push('progress', json(200, progressBody(castCount, ballotCount)));
            act(() => {
              pressKey(key);
            });
            await waitFor(() => expect(byId(container, 'seat-progress-count')).not.toBeNull(), WAIT);
            const count = byId(container, 'seat-progress-count') as HTMLElement;
            expect(count.textContent).toBe(`${String(castCount)} of ${String(ballotCount)}`);
            expect(count.classList.contains('font-mono')).toBe(true);
            expect(stateOf(container)).toBe('recorded');
          } finally {
            endRun();
          }
        }),
        RUNS,
      );
    },
    TEST_TIMEOUT_MS,
  );
});

type Action =
  | { readonly t: 'key'; readonly key: ChoiceKey; readonly ok: boolean }
  | { readonly t: 'retry'; readonly ok: boolean }
  | { readonly t: 'next'; readonly done: boolean };

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  fc.record({ t: fc.constant('key' as const), key: keyArb, ok: fc.boolean() }),
  fc.record({ t: fc.constant('retry' as const), ok: fc.boolean() }),
  fc.record({ t: fc.constant('next' as const), done: fc.integer({ min: 0, max: 3 }).map((n) => n === 0) }),
);

function applyAll(state: ArenaState, events: readonly ArenaEvent[]): ArenaState {
  return events.reduce(transition, state);
}

const CONTRACT_IDS: readonly string[] = [...VOTE_SCREEN_TEST_IDS, ...REVEAL_TEST_IDS, ...SEAT_PROGRESS_TEST_IDS];
const CONTRACT_STATES: readonly string[] = [...VOTE_SCREEN_STATES, ...REVEAL_STATES];

function expectContractAttrs(container: HTMLElement): void {
  for (const el of container.querySelectorAll('[data-state]')) {
    expect(CONTRACT_IDS).toContain(el.getAttribute('data-testid'));
    expect(CONTRACT_STATES).toContain(el.getAttribute('data-state'));
  }
  for (const el of container.querySelectorAll('[data-testid^="vote-"], [data-testid^="seat-progress"]')) {
    expect(CONTRACT_IDS).toContain(el.getAttribute('data-testid'));
  }
}

describe("Feature: vote-ui, Property 14: Rendered state always equals transition()'s output", () => {
  // **Validates: Requirements 4.13**
  it(
    'Feature: vote-ui, Property 14: data-state after each step equals transition() over the same events',
    async () => {
      const failure = json(500, buildProblem('internal-error', 'req-p14-0001', {}), 'application/problem+json');
      await fc.assert(
        fc.asyncProperty(
          fc.integer({ min: 0, max: 4 }).map((n) => n === 0),
          fc.array(actionArb, { maxLength: 10 }),
          async (startDone, actions) => {
            try {
              const server = new FakeServer();
              const releaseSeat = server.hold('seat');
              server.push('nextPair', json(200, startDone ? seatDoneBody() : pairBody(pairFor(0))));
              server.install();
              const { container } = renderVote(voteConfig('text'));
              let model: ArenaState = 'loading';
              // The seat reply is held until the initial state has been seen.
              await waitFor(() => expect(stateOf(container)).toBe(model), WAIT);
              releaseSeat(json(200, seatBody()));

              const settle = async (): Promise<boolean> => {
                if (model === 'seat-done') {
                  await waitFor(() => expect(byId(container, SEAT_DONE_MARKER_ID)).not.toBeNull(), WAIT);
                  return false;
                }
                await waitFor(() => expect(stateOf(container)).toBe(model), WAIT);
                if (model === 'recorded') {
                  await waitFor(() => expect(byId(container, 'seat-progress-count')).not.toBeNull(), WAIT);
                }
                expectContractAttrs(container);
                return true;
              };
              const queueBallot = (ok: boolean): void => {
                server.push('ballots', ok ? json(200, recordedBody()) : failure);
                if (ok) server.push('progress', json(200, progressBody(1, 4)));
              };

              model = applyAll(model, [{ type: startDone ? 'SEAT_DONE' : 'PAIR_READY' }]);
              if (!(await settle())) return;

              for (const [index, action] of actions.entries()) {
                const ballotsBefore = server.callsTo('ballots').length;
                if (action.t === 'key') {
                  const acts = model === 'pair-ready';
                  if (acts) queueBallot(action.ok);
                  act(() => {
                    pressKey(action.key);
                  });
                  model = applyAll(model, acts ? [{ type: 'SUBMIT' }, { type: action.ok ? 'RECORDED' : 'ERROR' }] : [{ type: 'SUBMIT' }]);
                  if (!acts) {
                    expect(stateOf(container)).toBe(model);
                    expect(server.callsTo('ballots')).toHaveLength(ballotsBefore);
                  }
                } else if (action.t === 'retry') {
                  if (model !== 'error') continue;
                  queueBallot(action.ok);
                  fireEvent.click(byId(container, ERROR_PANEL_TEST_IDS.retry) as HTMLElement);
                  model = applyAll(model, [
                    { type: 'RETRY' },
                    { type: 'PAIR_READY' },
                    { type: 'SUBMIT' },
                    { type: action.ok ? 'RECORDED' : 'ERROR' },
                  ]);
                } else {
                  if (model !== 'recorded') continue;
                  server.push('nextPair', json(200, action.done ? seatDoneBody() : pairBody(pairFor(index + 1))));
                  fireEvent.click(within(container).getByRole('button', { name: VOTE_LABELS.next }));
                  model = applyAll(model, [
                    { type: 'NEXT_PAIR', voterKind: 'counted' },
                    { type: action.done ? 'SEAT_DONE' : 'PAIR_READY' },
                  ]);
                }
                if (!(await settle())) return;
              }
              expect(server.unexpected).toEqual([]);
            } finally {
              endRun();
            }
          },
        ),
        RUNS,
      );
    },
    TEST_TIMEOUT_MS,
  );
});

describe('Feature: vote-ui, Property 15: Ballot retry reuses the original ballotToken', () => {
  // **Validates: Requirements 4.14**
  it(
    'Feature: vote-ui, Property 15: every retried ballot body equals the original body',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.array(failureArb, { minLength: 1, maxLength: 3 }),
          keyArb,
          fc.uuid(),
          async (failures, key, uid) => {
            try {
              const pair = { ...SAMPLE_PAIR, pairId: `pair-${uid}`, ballotToken: `token-${uid}` };
              const server = new FakeServer();
              const { container } = await mountAtPairReady(server, pair);
              server.push('ballots', ...failures, json(200, recordedBody())).push('progress', json(200, progressBody(1, 4)));
              act(() => {
                pressKey(key);
              });
              for (let i = 1; i <= failures.length; i += 1) {
                await waitFor(() => expect(stateOf(container)).toBe('error'), WAIT);
                await waitFor(() => expect(byId(container, ERROR_PANEL_TEST_IDS.retry)).not.toBeNull(), WAIT);
                fireEvent.click(byId(container, ERROR_PANEL_TEST_IDS.retry) as HTMLElement);
                await waitFor(() => expect(server.callsTo('ballots')).toHaveLength(i + 1), WAIT);
              }
              await waitFor(() => expect(stateOf(container)).toBe('recorded'), WAIT);
              const bodies = server.callsTo('ballots').map((call) => call.body);
              expect(bodies).toHaveLength(failures.length + 1);
              const original = { pairId: pair.pairId, ballotToken: pair.ballotToken, choice: KEY_CHOICE[key] };
              for (const body of bodies) expect(body).toStrictEqual(original);
              for (const call of server.callsTo('ballots')) expect(call.headers['idempotency-key']).toBeUndefined();
            } finally {
              endRun();
            }
          },
        ),
        RUNS,
      );
    },
    TEST_TIMEOUT_MS,
  );
});

describe('Feature: judge-door, Property 10 (Vote side): both panes sit under fixed labels', () => {
  // **Validates: Requirements 6.7**
  it(
    'Feature: judge-door, Property 10: the Vote screen names its panes exactly Left and Right for any outputs',
    async () => {
      await fc.assert(
        fc.asyncProperty(kindArb, outputArb, outputArb, async (kind, leftOutput, rightOutput) => {
          try {
            const pair: PairFixture = { ...SAMPLE_PAIR, leftOutput, rightOutput };
            const { container } = await mountAtPairReady(new FakeServer(), pair, kind);
            expect([...container.querySelectorAll('figcaption')].map((el) => el.textContent)).toEqual(['Left', 'Right']);
            expect(VOTE_LABELS.left).toBe('Left');
            expect(VOTE_LABELS.right).toBe('Right');
            if (kind === 'html') {
              expect([...container.querySelectorAll('iframe')].map((el) => el.getAttribute('title'))).toEqual([
                'Left output',
                'Right output',
              ]);
            }
          } finally {
            endRun();
          }
        }),
        RUNS,
      );
    },
    TEST_TIMEOUT_MS,
  );
});

describe('Feature: judge-door, Property 11: choice buttons carry the key hint only in a separate element', () => {
  // **Validates: Requirements 6.5, 6.6**
  it(
    'Feature: judge-door, Property 11: each button text node is the bare label; the hint is an aria-hidden kbd sibling',
    async () => {
      await fc.assert(
        fc.asyncProperty(kindArb, async (kind) => {
          try {
            const { container } = await mountAtPairReady(new FakeServer(), SAMPLE_PAIR, kind);
            const group = within(container).getByRole('group', { name: 'Your choice' });
            const buttons = within(group).getAllByRole('button');
            expect(buttons.map((b) => b.getAttribute('aria-keyshortcuts'))).toEqual(['1', '2', 't']);
            for (const [index, button] of buttons.entries()) {
              const label = BUTTON_LABEL[index] as string;
              expect(button.getAttribute('aria-label')).toBeNull();
              expect(within(group).getByRole('button', { name: label })).toBe(button);
              const kbds = button.querySelectorAll('kbd');
              expect(kbds).toHaveLength(1);
              expect(kbds[0]?.getAttribute('aria-hidden')).toBe('true');
              const textOutsideKbd = [...button.childNodes]
                .filter((node) => node.nodeName !== 'KBD')
                .map((node) => node.textContent)
                .join('');
              expect(textOutsideKbd).toBe(label);
              expect(textOutsideKbd).not.toMatch(/[0-9()]/);
            }
          } finally {
            endRun();
          }
        }),
        RUNS,
      );
    },
    TEST_TIMEOUT_MS,
  );
});

const countsArb = fc
  .tuple(fc.nat({ max: 1000 }), fc.nat({ max: 1000 }))
  .map(([a, b]) => ({ castCount: Math.min(a, b), ballotCount: Math.max(a, b) }));

describe('Feature: judge-door, Property 26: Finish and Next pair are shown by the progress comparison alone', () => {
  // **Validates: Requirements 6.1, 6.3**
  it(
    'Feature: judge-door, Property 26: Finish when castCount equals ballotCount, otherwise Next pair, never both',
    async () => {
      await fc.assert(
        fc.asyncProperty(countsArb, keyArb, async ({ castCount, ballotCount }, key) => {
          try {
            const server = new FakeServer();
            const { container } = await mountAtPairReady(server, SAMPLE_PAIR);
            server.push('ballots', json(200, recordedBody())).push('progress', json(200, progressBody(castCount, ballotCount)));
            act(() => {
              pressKey(key);
            });
            await waitFor(() => expect(byId(container, 'seat-progress-count')).not.toBeNull(), WAIT);
            const finish = within(container).queryAllByRole('button', { name: VOTE_LABELS.finish });
            const next = within(container).queryAllByRole('button', { name: VOTE_LABELS.next });
            if (castCount === ballotCount) {
              expect(finish).toHaveLength(1);
              expect(next).toHaveLength(0);
            } else {
              expect(finish).toHaveLength(0);
              expect(next).toHaveLength(1);
            }
          } finally {
            endRun();
          }
        }),
        RUNS,
      );
    },
    TEST_TIMEOUT_MS,
  );
});

describe("Feature: judge-door, Property 27: Finish always navigates to this round's seat-done screen", () => {
  // **Validates: Requirements 6.2**
  it(
    'Feature: judge-door, Property 27: pressing Finish lands on seat-done for the round, with no further next-pair call',
    async () => {
      await fc.assert(
        fc.asyncProperty(fc.integer({ min: 0, max: 1000 }), keyArb, async (total, key) => {
          try {
            const server = new FakeServer();
            const { container } = await mountAtPairReady(server, SAMPLE_PAIR);
            server.push('ballots', json(200, recordedBody())).push('progress', json(200, progressBody(total, total)));
            act(() => {
              pressKey(key);
            });
            await waitFor(() => expect(byId(container, 'seat-progress-count')).not.toBeNull(), WAIT);
            fireEvent.click(within(container).getByRole('button', { name: VOTE_LABELS.finish }));
            await waitFor(() => expect(byId(container, SEAT_DONE_MARKER_ID)?.textContent).toBe(ROUND_ID), WAIT);
            expect(server.callsTo('nextPair')).toHaveLength(1);
            expect(server.unexpected).toEqual([]);
          } finally {
            endRun();
          }
        }),
        RUNS,
      );
    },
    TEST_TIMEOUT_MS,
  );
});
