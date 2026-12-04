import fc from 'fast-check';
import { describe, it } from 'vitest';
import {
  REVEAL_STATES,
  VOTE_SCREEN_STATES,
  surfaceAttrs,
  transition,
} from '../src/index.ts';
import type { ArenaEvent, ArenaState, RevealContext, VoterKind } from '../src/index.ts';

const voterKind = fc.constantFrom<VoterKind>('counted', 'practice');
const context = (kinds: fc.Arbitrary<VoterKind>): fc.Arbitrary<RevealContext> =>
  fc.record({ voterKind: kinds, availability: fc.boolean() });

function eventArb(kinds: fc.Arbitrary<VoterKind>): fc.Arbitrary<ArenaEvent> {
  return fc.oneof(
    fc.constantFrom<ArenaEvent>(
      { type: 'LOAD' },
      { type: 'PAIR_READY' },
      { type: 'SUBMIT' },
      { type: 'RECORDED' },
      { type: 'SEAT_DONE' },
      { type: 'ERROR' },
      { type: 'RETRY' },
    ),
    kinds.map((k): ArenaEvent => ({ type: 'NEXT_PAIR', voterKind: k })),
    context(kinds).map((c): ArenaEvent => ({ type: 'OPEN_REVEAL_LINK', context: c })),
    context(kinds).map((c): ArenaEvent => ({ type: 'AVAILABILITY_UPDATED', context: c })),
  );
}

// A chunk is either one arbitrary event or a full vote cycle with an optional ending.
function chunkArb(kinds: fc.Arbitrary<VoterKind>): fc.Arbitrary<ArenaEvent[]> {
  const cycle = fc
    .tuple(kinds, context(kinds), fc.constantFrom('next', 'open', 'done', 'retry'))
    .map(([k, c, end]): ArenaEvent[] => {
      const head: ArenaEvent[] = [{ type: 'PAIR_READY' }, { type: 'SUBMIT' }];
      if (end === 'retry') return [...head, { type: 'ERROR' }, { type: 'RETRY' }];
      const tail: ArenaEvent =
        end === 'next'
          ? { type: 'NEXT_PAIR', voterKind: k }
          : end === 'open'
            ? { type: 'OPEN_REVEAL_LINK', context: c }
            : { type: 'SEAT_DONE' };
      return [...head, { type: 'RECORDED' }, tail];
    });
  return fc.oneof(
    eventArb(kinds).map((e): ArenaEvent[] => [e]),
    cycle,
  );
}

const sequenceArb = (kinds: fc.Arbitrary<VoterKind>) =>
  fc.array(chunkArb(kinds), { maxLength: 25 }).map((chunks) => chunks.flat());

function isAvailable(event: ArenaEvent): boolean {
  return (
    (event.type === 'OPEN_REVEAL_LINK' || event.type === 'AVAILABILITY_UPDATED') &&
    event.context.availability
  );
}

// Reference rules written from the design table, independent of the implementation.
// Returns undefined when the table rejects the (state, event, guard) triple.
function accepted(state: ArenaState, event: ArenaEvent): ArenaState | undefined {
  const row = `${state}|${event.type}`;
  switch (row) {
    case 'loading|LOAD':
      return 'loading';
    case 'loading|PAIR_READY':
      return 'pair-ready';
    case 'loading|SEAT_DONE':
    case 'recorded|SEAT_DONE':
      return 'seat-done';
    case 'pair-ready|SUBMIT':
      return 'submitting';
    case 'submitting|RECORDED':
      return 'recorded';
    case 'submitting|ERROR':
      return 'error';
    case 'error|RETRY':
    case 'recorded|NEXT_PAIR':
      return 'loading';
    case 'recorded|OPEN_REVEAL_LINK':
      return event.type === 'OPEN_REVEAL_LINK' &&
        event.context.voterKind === 'practice' &&
        event.context.availability
        ? 'reveal-shown'
        : undefined;
    case 'seat-done|OPEN_REVEAL_LINK':
      return event.type === 'OPEN_REVEAL_LINK' && event.context.voterKind === 'counted'
        ? event.context.availability
          ? 'reveal-shown'
          : 'reveal-pending'
        : undefined;
    case 'reveal-pending|AVAILABILITY_UPDATED':
      return isAvailable(event) ? 'reveal-shown' : undefined;
    case 'reveal-shown|NEXT_PAIR':
      return event.type === 'NEXT_PAIR' && event.voterKind === 'practice' ? 'loading' : undefined;
    default:
      return undefined;
  }
}

interface Step {
  readonly from: ArenaState;
  readonly event: ArenaEvent;
  readonly to: ArenaState;
}

function run(events: readonly ArenaEvent[]): Step[] {
  const steps: Step[] = [];
  let state: ArenaState = 'loading';
  for (const event of events) {
    const to = transition(state, event);
    steps.push({ from: state, event, to });
    state = to;
  }
  return steps;
}

const enters = (s: Step) => s.to === 'reveal-shown' && s.from !== 'reveal-shown';

describe('Testid_Contract transition properties', () => {
  // Feature: web-foundation, Property 10
  it('Feature: web-foundation, Property 10: reveal transition invariant', () => {
    // **Validates: Requirements 7.7, 7.9, 7.10, 7.11, 7.12, 7.13, 7.14, 7.15, 7.16, 7.17, 7.19, 7.20, 7.21, 7.22, 7.23**
    const allCounted = fc.constant<VoterKind>('counted');
    fc.assert(
      fc.property(
        fc.oneof(sequenceArb(voterKind), sequenceArb(allCounted)),
        sequenceArb(allCounted),
        (mixed, counted) => {
          for (const events of [mixed, counted]) {
            const steps = run(events);
            const isCountedOnly = events === counted;
            for (const step of steps) {
              const { from, event, to } = step;
              // (a) every entry into reveal-shown carries availability true
              if (enters(step) && !isAvailable(event)) return false;
              // (b) a counted voter never reaches reveal-shown straight from recorded
              if (
                enters(step) &&
                from === 'recorded' &&
                event.type === 'OPEN_REVEAL_LINK' &&
                event.context.voterKind === 'counted'
              ) {
                return false;
              }
              if (isCountedOnly && enters(step) && from !== 'seat-done' && from !== 'reveal-pending') {
                return false;
              }
              // (c) reveal-pending only leaves on an event with availability true
              if (from === 'reveal-pending' && to !== from && !isAvailable(event)) return false;
              // (d) rejected triples leave the state unchanged; accepted ones match the table
              const expected = accepted(from, event);
              if (expected === undefined ? to !== from : to !== expected) return false;
              // (e) named edges
              if (from === 'recorded' && event.type === 'NEXT_PAIR' && to !== 'loading') return false;
              if (from === 'error' && event.type === 'RETRY' && to !== 'loading') return false;
              if (
                (from === 'loading' || from === 'recorded') &&
                event.type === 'SEAT_DONE' &&
                to !== 'seat-done'
              ) {
                return false;
              }
              if (from === 'reveal-shown' && event.type === 'NEXT_PAIR') {
                if ((to === 'loading') !== (event.voterKind === 'practice')) return false;
              }
            }
          }
          return true;
        },
      ),
      { numRuns: 300 },
    );
  });

  // Feature: web-foundation, Property 11
  it('Feature: web-foundation, Property 11: every data-state value emitted is in its typed list', () => {
    // **Validates: Requirements 7.1, 7.2, 7.3**
    const listed: readonly string[] = [...VOTE_SCREEN_STATES, ...REVEAL_STATES];
    fc.assert(
      fc.property(sequenceArb(voterKind), (events) => {
        const steps = run(events);
        for (const { to } of steps) {
          if (!listed.includes(to)) return false;
          const attrs = isReveal(to)
            ? surfaceAttrs('reveal-view', to)
            : surfaceAttrs('vote-screen', to);
          if (attrs['data-state'] !== to || !listed.includes(attrs['data-state'])) return false;
        }
        return true;
      }),
      { numRuns: 200 },
    );
  });
});

function isReveal(state: ArenaState): state is (typeof REVEAL_STATES)[number] {
  return (REVEAL_STATES as readonly string[]).includes(state);
}
