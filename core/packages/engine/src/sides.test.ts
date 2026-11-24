import { describe, expect, it } from 'vitest';
import { createGenerator } from './random.js';
import { assignSides } from './sides.js';
import type { SeatPairInput, SideAssignment } from './sides.js';

function gen(seed: string) {
  const g = createGenerator(seed);
  if (!g.ok) throw new Error('expected a generator');
  return g.value;
}

function pairsFor(workflows: number, perWorkflow: number): SeatPairInput[] {
  const out: SeatPairInput[] = [];
  for (let w = 0; w < workflows; w++) {
    for (let k = 0; k < perWorkflow; k++) {
      out.push({ workflowIndex: w, workflowOutputId: `w${w}-${k}-a`, baselineOutputId: `w${w}-${k}-b` });
    }
  }
  return out;
}

function run(pairs: SeatPairInput[], seed: string): SideAssignment {
  const r = assignSides(pairs, gen(seed));
  if (!r.ok) throw new Error('expected an assignment');
  return r.value;
}

function leftCount(a: SideAssignment, workflow?: number): { left: number; total: number } {
  const rows = a.placements.filter((p) => workflow === undefined || p.workflowIndex === workflow);
  return { left: rows.filter((p) => p.left === 'workflow').length, total: rows.length };
}

describe('assignSides', () => {
  it('balances the default seat exactly: 6 left overall, 2 per workflow', () => {
    for (const seed of ['a', 'b', 'c', 'd', 'e']) {
      const a = run(pairsFor(3, 4), seed);
      expect(leftCount(a)).toEqual({ left: 6, total: 12 });
      for (let w = 0; w < 3; w++) expect(leftCount(a, w)).toEqual({ left: 2, total: 4 });
    }
  });

  it('keeps every difference at most 1 for odd per-workflow counts', () => {
    for (let n = 0; n < 40; n++) {
      const a = run(pairsFor(3, 3), `seed-${n}`);
      const all = leftCount(a);
      expect(Math.abs(2 * all.left - all.total)).toBeLessThanOrEqual(1);
      for (let w = 0; w < 3; w++) {
        const c = leftCount(a, w);
        expect(Math.abs(2 * c.left - c.total)).toBeLessThanOrEqual(1);
      }
    }
  });

  it('places each output exactly once per pair', () => {
    const pairs = pairsFor(3, 3);
    const a = run(pairs, 'once');
    a.placements.forEach((p, i) => {
      const src = pairs[i] as SeatPairInput;
      expect([p.leftOutputId, p.rightOutputId].sort()).toEqual(
        [src.workflowOutputId, src.baselineOutputId].sort(),
      );
      expect(p.left).not.toBe(p.right);
    });
  });

  it('gives the same sides for the same seed and differs across seeds', () => {
    const pairs = pairsFor(3, 4);
    expect(run(pairs, 'same')).toEqual(run(pairs, 'same'));
    const seeds = ['s1', 's2', 's3', 's4'];
    const sides = new Set(seeds.map((s) => run(pairs, s).placements.map((p) => p.left).join()));
    expect(sides.size).toBeGreaterThan(1);
  });

  it('returns a ValidationError naming the generator when it is missing', () => {
    for (const missing of [undefined, null]) {
      const r = assignSides(pairsFor(3, 4), missing as unknown as undefined);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe('ValidationError');
        expect(r.error.details).toMatchObject({ field: 'generator' });
        expect(r.error.message).toBe('A generator is required to assign sides.');
        expect(r.error.message.toLowerCase()).not.toContain('seed');
      }
    }
  });

  it('returns a ValidationError for an empty list', () => {
    const empty = assignSides([], gen('x'));
    expect(!empty.ok && empty.error.code).toBe('ValidationError');
  });

  it('rejects a pair whose two output ids are equal and names the pair index', () => {
    const pairs: SeatPairInput[] = [
      { workflowIndex: 0, workflowOutputId: 'a', baselineOutputId: 'b' },
      { workflowIndex: 0, workflowOutputId: 'o', baselineOutputId: 'o' },
    ];
    const same = assignSides(pairs, gen('x'));
    expect(same.ok).toBe(false);
    if (!same.ok) {
      expect(same.error.code).toBe('ValidationError');
      expect(same.error.message).toContain('equal');
      expect(same.error.details).toMatchObject({ pairIndex: 1 });
    }
  });

  it('accepts a pair of different outputs, possibly identical text, when the ids differ', () => {
    const r = assignSides([{ workflowIndex: 0, workflowOutputId: 'out-1', baselineOutputId: 'out-2' }], gen('x'));
    expect(r.ok).toBe(true);
  });
});
