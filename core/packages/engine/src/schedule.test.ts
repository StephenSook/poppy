import { describe, expect, it } from 'vitest';
import { buildSchedule } from './schedule.js';
import type { SeatSchedule } from './schedule.js';
import { createGenerator } from './random.js';
import type { PartialRoundPlan } from './plan.js';

function build(plan: PartialRoundPlan, seed: string) {
  const g = createGenerator(seed);
  if (!g.ok) throw new Error('expected a generator');
  return buildSchedule(plan, g.value);
}

function mustBuild(plan: PartialRoundPlan, seed: string): SeatSchedule {
  const r = build(plan, seed);
  if (!r.ok) throw new Error('expected a schedule');
  return r.value;
}

function checkSchedule(s: SeatSchedule, seats: number, perTask: number): void {
  expect(s.seats).toHaveLength(seats);
  const counts = new Map<string, number>();
  let total = 0;
  for (const seat of s.seats) {
    expect(seat.ballots).toHaveLength(12);
    expect(new Set(seat.ballots.map((b) => b.taskIndex)).size).toBe(12);
    for (let w = 0; w < 3; w++) {
      expect(seat.ballots.filter((b) => b.workflowIndex === w)).toHaveLength(4);
    }
    for (const b of seat.ballots) {
      const key = `${b.workflowIndex}:${b.taskIndex}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      total++;
    }
  }
  expect(total).toBe(seats * 12);
  expect(counts.size).toBe(60);
  for (const n of counts.values()) expect(n).toBe(perTask);
}

describe('buildSchedule', () => {
  it('schedules the default plan: 480 ballots, 8 per (workflow, task)', () => {
    checkSchedule(mustBuild({}, 'seed-a'), 40, 8);
  });

  it('schedules the 25-seat plan: 300 ballots, 5 per (workflow, task)', () => {
    checkSchedule(
      mustBuild({ seats: 25, countedBallotsPerTaskPerWorkflow: 5 }, 'seed-a'),
      25,
      5,
    );
  });

  it('gives the same schedule for the same seed', () => {
    expect(mustBuild({}, 'seed-a')).toEqual(mustBuild({}, 'seed-a'));
  });

  it('gives a different schedule for a different seed', () => {
    expect(mustBuild({}, 'seed-a')).not.toEqual(mustBuild({}, 'seed-b'));
  });

  it('returns a ValidationError for an undefined generator', () => {
    const r = buildSchedule({}, undefined);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('ValidationError');
      expect(r.error.details['field']).toBe('generator');
      expect(r.error.message).toMatch(/generator/i);
      expect(r.error.message).not.toMatch(/seed/i);
    }
  });

  it('returns a ValidationError for a null generator', () => {
    const r = buildSchedule({}, null as unknown as undefined);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('ValidationError');
      expect(r.error.details['field']).toBe('generator');
      expect(r.error.message).toMatch(/generator/i);
      expect(r.error.message).not.toMatch(/seed/i);
    }
  });

  it('reports the missing generator first when the plan is also invalid', () => {
    const r = buildSchedule({ seats: 41 }, undefined);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('ValidationError');
      expect(r.error.details['field']).toBe('generator');
    }
  });

  it('returns the validatePlan error for an invalid plan', () => {
    const r = build({ seats: 41 }, 'seed-a');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('PlanError');
      expect(r.error.details['check']).toBe('total-ballots');
    }
  });
});
