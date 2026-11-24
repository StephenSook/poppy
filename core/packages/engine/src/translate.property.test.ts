import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { emptyRoundState, recordBallot } from './ballots.js';
import type { RoundState } from './ballots.js';
import { armResultToChoice, translateChoice, translateRecordedBallot } from './translate.js';
import type { ArmResult } from './translate.js';
import type { Ballot, Choice, EvidenceClass, PrivateMapping } from './types.js';

const NUM_RUNS = 100;

// ---------------------------------------------------------------------------------------------
// Generated inputs
// ---------------------------------------------------------------------------------------------

/** Ids use an alphabet with no w, b, l, r, c or digits, so no id can contain an Arm name by chance. */
const ID_CHARS = 'ghijkmnopqstuvxyz'.split('');
const idArb: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...ID_CHARS), { minLength: 1, maxLength: 12 })
  .map((c) => c.join(''));

const choiceArb: fc.Arbitrary<Choice> = fc.constantFrom<Choice>('left', 'right', 'tie');
const armResultArb: fc.Arbitrary<ArmResult> = fc.constantFrom<ArmResult>('workflow', 'baseline', 'tie');
const evidenceArb: fc.Arbitrary<EvidenceClass> = fc.constantFrom<EvidenceClass>('counted', 'judge', 'guest');

const mappingArb: fc.Arbitrary<PrivateMapping> = fc
  .record({
    pairId: idArb,
    workflowId: idArb,
    taskId: idArb,
    workflowOnLeft: fc.boolean(),
  })
  .map(({ pairId, workflowId, taskId, workflowOnLeft }) => ({
    pairId,
    workflowId,
    taskId,
    left: workflowOnLeft ? ('workflow' as const) : ('baseline' as const),
    right: workflowOnLeft ? ('baseline' as const) : ('workflow' as const),
  }));

interface RecordedCase {
  state: RoundState;
  /** Each recorded ballot with the mapping it was built from. */
  entries: { ballot: Ballot; mapping: PrivateMapping }[];
}

/** A sequence of valid Ballots with distinct tokens, recorded at arbitrary finite times. */
const recordedCaseArb: fc.Arbitrary<RecordedCase> = fc
  .array(
    fc.record({
      mapping: mappingArb,
      choice: choiceArb,
      seatId: idArb,
      evidenceClass: evidenceArb,
      now: fc.double({ noNaN: true, noDefaultInfinity: true }),
    }),
    { minLength: 1, maxLength: 12 },
  )
  .map((rows) => {
    const start = emptyRoundState(Number.MAX_VALUE);
    if (!start.ok) throw new Error('generator built an invalid round');
    let state = start.value;
    const entries: RecordedCase['entries'] = [];
    rows.forEach((row, i) => {
      const ballot: Ballot = {
        ballotToken: `tok-${'ghijkmnopqstuvxyz'[i % 17]}${i}`,
        pairId: row.mapping.pairId,
        choice: row.choice,
        seatId: row.seatId,
        evidenceClass: row.evidenceClass,
        taskId: row.mapping.taskId,
        workflowId: row.mapping.workflowId,
      };
      const r = recordBallot(state, ballot, row.now);
      if (!r.ok) throw new Error('generator built an invalid ballot');
      state = r.value;
      entries.push({ ballot, mapping: row.mapping });
    });
    return { state, entries };
  });

function swapped(m: PrivateMapping): PrivateMapping {
  return { ...m, left: m.right, right: m.left };
}

// ---------------------------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------------------------

describe('Feature: arena-core, Property 10: Choice translation round trip', () => {
  // Feature: arena-core, Property 10
  it('Feature: arena-core, Property 10: translating a Choice and back returns the Choice', () => {
    fc.assert(
      fc.property(mappingArb, choiceArb, (mapping, c) => {
        const t = translateChoice(mapping, c);
        expect(t.ok).toBe(true);
        if (!t.ok) return;
        const back = armResultToChoice(mapping, t.value);
        expect(back.ok).toBe(true);
        if (!back.ok) return;
        expect(back.value).toBe(c);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 10
  it('Feature: arena-core, Property 10: translating an ArmResult to a Choice and back returns the ArmResult', () => {
    fc.assert(
      fc.property(mappingArb, armResultArb, (mapping, r) => {
        const c = armResultToChoice(mapping, r);
        expect(c.ok).toBe(true);
        if (!c.ok) return;
        const back = translateChoice(mapping, c.value);
        expect(back.ok).toBe(true);
        if (!back.ok) return;
        expect(back.value).toBe(r);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 10
  it('Feature: arena-core, Property 10: every recorded ballot round-trips with its own mapping', () => {
    fc.assert(
      fc.property(recordedCaseArb, ({ state, entries }) => {
        expect(state.ballots).toHaveLength(entries.length);
        for (const { ballot, mapping } of entries) {
          const stored = state.ballots.find((r) => r.ballot.ballotToken === ballot.ballotToken);
          expect(stored).toBeDefined();
          const t = translateRecordedBallot(state, ballot.ballotToken, mapping);
          expect(t.ok).toBe(true);
          if (!t.ok) return;
          const back = armResultToChoice(mapping, t.value);
          expect(back.ok).toBe(true);
          if (!back.ok) return;
          expect(back.value).toBe(stored?.ballot.choice);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 10
  it('Feature: arena-core, Property 10: swapping left and right in the mapping gives the other Arm', () => {
    fc.assert(
      fc.property(mappingArb, (mapping) => {
        const other = swapped(mapping);
        for (const c of ['left', 'right'] as const) {
          const a = translateChoice(mapping, c);
          const b = translateChoice(other, c);
          expect(a.ok && b.ok).toBe(true);
          if (!a.ok || !b.ok) return;
          expect(a.value).not.toBe(b.value);
          expect(['workflow', 'baseline']).toContain(a.value);
          expect(['workflow', 'baseline']).toContain(b.value);
        }
        const tieA = translateChoice(mapping, 'tie');
        const tieB = translateChoice(other, 'tie');
        expect(tieA).toEqual({ ok: true, value: 'tie' });
        expect(tieB).toEqual({ ok: true, value: 'tie' });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 10
  it('Feature: arena-core, Property 10: translation reads only the mapping; recording adds no ArmResult', () => {
    fc.assert(
      fc.property(recordedCaseArb, ({ state, entries }) => {
        const ballotKeys = ['ballotToken', 'pairId', 'choice', 'seatId', 'evidenceClass', 'taskId', 'workflowId'];
        for (const r of state.ballots) {
          expect(Object.keys(r).sort()).toEqual(['ballot', 'recordedAt']);
          expect(Object.keys(r.ballot).sort()).toEqual([...ballotKeys].sort());
          for (const [k, v] of [...Object.entries(r), ...Object.entries(r.ballot)]) {
            expect(k === 'workflow' || k === 'baseline').toBe(false);
            expect(v === 'workflow' || v === 'baseline').toBe(false);
          }
        }
        for (const { ballot, mapping } of entries) {
          const wrong: PrivateMapping = { ...mapping, pairId: `${mapping.pairId}x` };
          const t = translateRecordedBallot(state, ballot.ballotToken, wrong);
          expect(t.ok).toBe(false);
          if (t.ok) return;
          expect(t.error.code).toBe('ValidationError');
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
