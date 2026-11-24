import { describe, expect, it } from 'vitest';
import { emptyRoundState as emptyRoundStateWith, recordBallot } from './ballots.js';
import { translateRecordedBallot } from './index.js';
import { armResultToChoice, translateChoice } from './translate.js';
import type { Arm, Ballot, Choice, PrivateMapping, RoundState } from './index.js';

/** An empty round whose Round_Deadline lies far beyond every time these tests use. */
function emptyRoundState(): RoundState {
  const r = emptyRoundStateWith(Number.MAX_SAFE_INTEGER);
  if (!r.ok) throw new Error('setup failed');
  return r.value;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function mapping(left: Arm, right: Arm): PrivateMapping {
  return { pairId: 'pair-1', left, right, workflowId: 'wf-1', taskId: 'task-1' };
}

const ballot: Ballot = {
  ballotToken: 'tok-1',
  pairId: 'pair-1',
  choice: 'right',
  seatId: 'seat-1',
  evidenceClass: 'counted',
  taskId: 'task-1',
  workflowId: 'wf-1',
};

function recorded() {
  const r = recordBallot(emptyRoundState(), ballot, 1);
  if (!r.ok) throw new Error('setup failed');
  return r.value;
}

describe('translateChoice', () => {
  it('translates with the workflow on the left', () => {
    const m = deepFreeze(mapping('workflow', 'baseline'));
    expect(translateChoice(m, 'left')).toEqual({ ok: true, value: 'workflow' });
    expect(translateChoice(m, 'right')).toEqual({ ok: true, value: 'baseline' });
    expect(translateChoice(m, 'tie')).toEqual({ ok: true, value: 'tie' });
  });

  it('translates with the workflow on the right', () => {
    const m = deepFreeze(mapping('baseline', 'workflow'));
    expect(translateChoice(m, 'left')).toEqual({ ok: true, value: 'baseline' });
    expect(translateChoice(m, 'right')).toEqual({ ok: true, value: 'workflow' });
    expect(translateChoice(m, 'tie')).toEqual({ ok: true, value: 'tie' });
  });

  it('rejects a mapping with the same Arm on both sides, naming the field', () => {
    const r = translateChoice(mapping('workflow', 'workflow'), 'left');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('ValidationError');
    expect(r.error.details.field).toBe('right');
  });

  it('rejects a non-Arm side without echoing the value', () => {
    const r = translateChoice({ ...mapping('workflow', 'baseline'), left: 'secret-arm' as never }, 'left');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.details.field).toBe('left');
    expect(JSON.stringify(r.error)).not.toContain('secret-arm');
  });

  it('rejects an unknown choice without echoing it', () => {
    const r = translateChoice(mapping('workflow', 'baseline'), 'secret-choice' as never);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('ValidationError');
    expect(r.error.details.field).toBe('choice');
    expect(JSON.stringify(r.error)).not.toContain('secret-choice');
  });
});

describe('armResultToChoice', () => {
  it('returns the original Choice for each orientation and choice', () => {
    const choices: Choice[] = ['left', 'right', 'tie'];
    for (const m of [mapping('workflow', 'baseline'), mapping('baseline', 'workflow')]) {
      for (const c of choices) {
        const t = translateChoice(m, c);
        expect(t.ok).toBe(true);
        if (!t.ok) return;
        expect(armResultToChoice(m, t.value)).toEqual({ ok: true, value: c });
      }
    }
  });

  it('rejects a result that is on neither side', () => {
    const r = armResultToChoice(mapping('workflow', 'baseline'), 'secret-arm' as never);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.details.field).toBe('result');
    expect(JSON.stringify(r.error)).not.toContain('secret-arm');
  });

  it('rejects an invalid mapping', () => {
    const r = armResultToChoice(mapping('baseline', 'baseline'), 'baseline');
    expect(r.ok).toBe(false);
  });
});

describe('translateRecordedBallot', () => {
  it('translates after the ballot is recorded, without changing the state', () => {
    const state = deepFreeze(recorded());
    const m = deepFreeze(mapping('baseline', 'workflow'));
    const stateBefore = structuredClone(state);
    const mappingBefore = structuredClone(m);
    expect(translateRecordedBallot(state, 'tok-1', m)).toEqual({ ok: true, value: 'workflow' });
    expect(state).toEqual(stateBefore);
    expect(m).toEqual(mappingBefore);
  });

  it('is the only translation the package entry point exports', async () => {
    const entry: Record<string, unknown> = await import('./index.js');
    expect(entry['translateRecordedBallot']).toBe(translateRecordedBallot);
    expect(Object.hasOwn(entry, 'translateChoice')).toBe(false);
    expect(Object.hasOwn(entry, 'armResultToChoice')).toBe(false);
  });

  it('rejects an unknown token', () => {
    const r = translateRecordedBallot(recorded(), 'nope', mapping('workflow', 'baseline'));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.details.field).toBe('ballotToken');
  });

  it('rejects before anything is recorded', () => {
    expect(translateRecordedBallot(emptyRoundState(), 'tok-1', mapping('workflow', 'baseline')).ok).toBe(false);
  });

  it.each(['pairId', 'workflowId', 'taskId'] as const)('rejects a mapping with a different %s', (field) => {
    const r = translateRecordedBallot(recorded(), 'tok-1', { ...mapping('workflow', 'baseline'), [field]: 'other' });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('ValidationError');
    expect(r.error.details.field).toBe(field);
    expect(JSON.stringify(r.error)).not.toContain('other');
  });
});

describe('recordBallot parameters', () => {
  it('do not include a PrivateMapping', () => {
    // Never called. The directive fails the typecheck if the call becomes valid.
    function typeCheckOnly(): void {
      // @ts-expect-error recordBallot must not accept a PrivateMapping as a fourth argument.
      recordBallot(emptyRoundState(), ballot, 1, mapping('workflow', 'baseline'));
      // @ts-expect-error recordBallot must not accept a PrivateMapping in place of the ballot.
      recordBallot(emptyRoundState(), mapping('workflow', 'baseline'), 1);
    }
    expect(typeof typeCheckOnly).toBe('function');
  });
});
