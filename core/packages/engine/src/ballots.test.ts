import { describe, expect, it } from 'vitest';
import { emptyRoundState as emptyRoundStateWith, recordBallot } from './ballots.js';
import type { Ballot, RoundState, VoterBallotSubmission } from './index.js';

/** An empty round whose Round_Deadline lies far beyond every time these tests use. */
function emptyRoundState(): RoundState {
  const r = emptyRoundStateWith(Number.MAX_SAFE_INTEGER);
  if (!r.ok) throw new Error('setup failed');
  return r.value;
}

const base: Ballot = {
  ballotToken: 'tok-1',
  pairId: 'pair-1',
  choice: 'left',
  seatId: 'seat-1',
  evidenceClass: 'counted',
  taskId: 'task-1',
  workflowId: 'wf-1',
};

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function stateWith(ballot: Ballot, now = 10): RoundState {
  const r = recordBallot(emptyRoundState(), ballot, now);
  if (!r.ok) throw new Error('setup failed');
  return r.value;
}

describe('recordBallot', () => {
  it('stores a valid ballot as a copy with the time of the call', () => {
    const input = { ...base };
    const r = recordBallot(emptyRoundState(), input, 5);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.ballots).toEqual([{ ballot: base, recordedAt: 5 }]);
    expect(r.value.ballots[0]?.ballot).not.toBe(input);
  });

  it('does not store extra fields', () => {
    const r = recordBallot(emptyRoundState(), { ...base, extra: 'x' } as Ballot, 1);
    expect(r.ok && r.value.ballots[0]?.ballot).toEqual(base);
  });

  it('rejects an unknown choice without echoing it', () => {
    const r = recordBallot(emptyRoundState(), { ...base, choice: 'secret-choice' as never }, 1);
    expect(r).toMatchObject({ ok: false, error: { code: 'ValidationError', details: { field: 'choice' } } });
    expect(JSON.stringify(r)).not.toContain('secret-choice');
  });

  it('rejects a missing evidenceClass', () => {
    const { evidenceClass: _omit, ...rest } = base;
    const r = recordBallot(emptyRoundState(), rest as Ballot, 1);
    expect(r).toMatchObject({
      ok: false,
      error: { code: 'ValidationError', details: { field: 'evidenceClass', reason: 'missing' } },
    });
  });

  it('rejects an unknown evidenceClass without echoing it', () => {
    const r = recordBallot(emptyRoundState(), { ...base, evidenceClass: 'vip-class' as never }, 1);
    expect(r).toMatchObject({
      ok: false,
      error: { code: 'ValidationError', details: { field: 'evidenceClass', reason: 'unknown' } },
    });
    expect(JSON.stringify(r)).not.toContain('vip-class');
  });

  it('rejects an empty token, an empty pairId and a non-string field', () => {
    expect(recordBallot(emptyRoundState(), { ...base, ballotToken: '' }, 1)).toMatchObject({
      ok: false,
      error: { code: 'ValidationError', details: { field: 'ballotToken' } },
    });
    expect(recordBallot(emptyRoundState(), { ...base, pairId: '' }, 1)).toMatchObject({
      ok: false,
      error: { code: 'ValidationError', details: { field: 'pairId' } },
    });
    expect(recordBallot(emptyRoundState(), { ...base, seatId: 7 as never }, 1)).toMatchObject({
      ok: false,
      error: { code: 'ValidationError', details: { field: 'seatId' } },
    });
  });

  it('rejects a missing ballot and a non-finite now', () => {
    expect(recordBallot(emptyRoundState(), null as never, 1)).toMatchObject({
      ok: false,
      error: { details: { field: 'ballot' } },
    });
    expect(recordBallot(emptyRoundState(), base, Number.NaN)).toMatchObject({
      ok: false,
      error: { code: 'ValidationError', details: { field: 'now' } },
    });
  });

  it('stores one ballot for a repeated token with the same choice', () => {
    const once = stateWith(base, 10);
    const snapshot = structuredClone(once);
    const twice = recordBallot(once, { ...base }, 99);
    expect(twice.ok).toBe(true);
    if (!twice.ok) return;
    expect(twice.value).toEqual(snapshot);
    expect(once).toEqual(snapshot);
    expect(twice.value.ballots).toHaveLength(1);
    expect(twice.value.ballots[0]?.recordedAt).toBe(10);
  });

  it('keeps the first ballot and returns a conflict for a different choice', () => {
    const once = deepFreeze(stateWith(base));
    const r = recordBallot(once, { ...base, choice: 'right' }, 11);
    expect(r).toMatchObject({ ok: false, error: { code: 'ConflictError', details: { field: 'choice' } } });
    expect(once.ballots).toHaveLength(1);
    expect(once.ballots[0]?.ballot.choice).toBe('left');
    const text = JSON.stringify(r);
    expect(text).not.toContain('left');
    expect(text).not.toContain('right');
  });

  it('treats the same token and choice with another pair, seat or class as a conflict', () => {
    const once = stateWith(base);
    for (const change of [
      { pairId: 'pair-2' },
      { seatId: 'seat-2' },
      { taskId: 'task-2' },
      { workflowId: 'wf-2' },
      { evidenceClass: 'guest' as const },
    ]) {
      const r = recordBallot(once, { ...base, ...change }, 11);
      expect(r).toMatchObject({ ok: false, error: { code: 'ConflictError', details: { field: 'ballotToken' } } });
    }
  });

  it('stores a different token as a second ballot, in insertion order', () => {
    const once = stateWith(base);
    const r = recordBallot(once, { ...base, ballotToken: 'tok-2', choice: 'tie' }, 12);
    expect(r.ok && r.value.ballots.map((b) => b.ballot.ballotToken)).toEqual(['tok-1', 'tok-2']);
  });

  it('never changes its input state or ballot', () => {
    const state = deepFreeze(stateWith(base));
    const ballot = deepFreeze({ ...base, ballotToken: 'tok-3' });
    const snapshot = structuredClone(state);
    expect(recordBallot(state, ballot, 20).ok).toBe(true);
    expect(recordBallot(state, { ...ballot, choice: 'zzz' as never }, 20).ok).toBe(false);
    expect(recordBallot(state, { ...base, choice: 'tie' }, 20).ok).toBe(false);
    expect(state).toEqual(snapshot);
    expect(ballot.ballotToken).toBe('tok-3');
  });

  it('does not accept a VoterBallotSubmission', () => {
    // Never called: these lines exist only to be typechecked.
    const typeOnly = () => {
      const submission: VoterBallotSubmission = { pairId: 'p', ballotToken: 't', choice: 'left' };
      // @ts-expect-error a client submission lacks the server-side fields
      recordBallot(emptyRoundState(), submission, 1);
    };
    expect(typeof typeOnly).toBe('function');
  });
});
