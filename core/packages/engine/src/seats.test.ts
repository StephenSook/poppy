import { describe, expect, it } from 'vitest';
import { buildSchedule, createGenerator, createRoundState, emptyRoundState, recordBallot, requestSeat } from './index.js';
import type { RoundState, SeatSchedule } from './index.js';

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function seeded(plan = {}): RoundState {
  const g = createGenerator('seat-test-seed');
  if (!g.ok) throw new Error('setup failed');
  const s = buildSchedule(plan, g.value);
  if (!s.ok) throw new Error('setup failed');
  const state = createRoundState(
    s.value,
    Array.from({ length: 50 }, (_, i) => `wf-${i}`).slice(0, workflowCount(s.value)),
    Array.from({ length: 10000 }, (_, i) => `task-${i}`).slice(0, taskCount(s.value)),
  );
  if (!state.ok) throw new Error('setup failed');
  return state.value;
}

function workflowCount(s: SeatSchedule): number {
  return Math.max(...s.seats.flatMap((p) => p.ballots.map((b) => b.workflowIndex))) + 1;
}

function taskCount(s: SeatSchedule): number {
  return Math.max(...s.seats.flatMap((p) => p.ballots.map((b) => b.taskIndex))) + 1;
}

function request(state: RoundState, id: string, now = 1) {
  const r = requestSeat(state, id, now);
  if (!r.ok) throw new Error('request failed');
  return r.value;
}

describe('createRoundState', () => {
  it('gives 40 open, unassigned seats for the default plan', () => {
    const state = seeded();
    expect(state.seats).toHaveLength(40);
    expect(state.ballots).toEqual([]);
    expect(state.seats.every((s) => s.status === 'open' && s.studyIdentity === null && s.ballots.length === 12)).toBe(true);
    expect(new Set(state.seats.map((s) => s.seatId)).size).toBe(40);
  });

  it('keeps emptyRoundState valid with no seats', () => {
    expect(emptyRoundState()).toEqual({ ballots: [], seats: [] });
  });
});

describe('requestSeat', () => {
  it('assigns the first open seat to a new identity', () => {
    const state = deepFreeze(seeded());
    const { state: next, seat } = request(state, 'person-a', 7);
    expect(seat.studyIdentity).toBe('person-a');
    expect(seat.assignedAt).toBe(7);
    expect(seat.status).toBe('open');
    expect(seat.seatId).toBe(state.seats[0]?.seatId);
    expect(next.seats[0]).toEqual(seat);
    expect(next.seats.filter((s) => s.studyIdentity !== null)).toHaveLength(1);
  });

  it('returns the same seat and an unchanged state for a second request', () => {
    const first = request(seeded(), 'person-a', 7);
    const second = request(first.state, 'person-a', 99);
    expect(second.seat).toEqual(first.seat);
    expect(second.state).toEqual(first.state);
    expect(second.state.seats.filter((s) => s.studyIdentity !== null)).toHaveLength(1);
  });

  it('gives different identities different seats', () => {
    const a = request(seeded(), 'person-a');
    const b = request(a.state, 'person-b');
    expect(b.seat.seatId).not.toBe(a.seat.seatId);
    expect(b.state.seats.filter((s) => s.studyIdentity !== null)).toHaveLength(2);
  });

  it('returns a SeatError without the identity once every seat is held', () => {
    let state = seeded();
    for (let i = 0; i < 40; i++) state = request(state, `person-${i}`).state;
    const r = requestSeat(state, 'secret-newcomer', 1);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('SeatError');
    expect(r.error.details).toEqual({ field: 'seat', reason: 'no-seat-available' });
    expect(JSON.stringify(r.error)).not.toContain('secret-newcomer');
    // A holder can still get their seat back when the round is full.
    expect(requestSeat(state, 'person-3', 1).ok).toBe(true);
  });

  it.each([
    ['empty identity', '', 1, 'studyIdentity'],
    ['non-string identity', 5 as unknown as string, 1, 'studyIdentity'],
    ['NaN now', 'person-a', Number.NaN, 'now'],
    ['infinite now', 'person-a', Number.POSITIVE_INFINITY, 'now'],
    ['string now', 'person-a', '1' as unknown as number, 'now'],
  ])('rejects %s and names the field', (_name, id, now, field) => {
    const r = requestSeat(seeded(), id, now);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('ValidationError');
    expect(r.error.details.field).toBe(field);
  });

  it('does not mutate frozen inputs', () => {
    const state = deepFreeze(seeded());
    const before = JSON.stringify(state);
    request(state, 'person-a');
    request(state, 'person-a');
    expect(JSON.stringify(state)).toBe(before);
  });

  it('keeps seats when a ballot is recorded', () => {
    const { state } = request(seeded(), 'person-a');
    const r = recordBallot(
      state,
      {
        ballotToken: 't',
        pairId: 'p',
        choice: 'left',
        seatId: 'seat-0',
        evidenceClass: 'counted',
        taskId: 'k',
        workflowId: 'w',
      },
      2,
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.seats).toEqual(state.seats);
  });
});
