import { describe, expect, it } from 'vitest';
import { createGenerator, resolveGenerator } from './random.js';
import type { SeededGenerator } from './random.js';

function draw(seed: unknown, n: number): number[] {
  const r = createGenerator(seed);
  if (!r.ok) throw new Error('expected a generator');
  return Array.from({ length: n }, () => r.value.nextUint32());
}

describe('Seeded_Generator', () => {
  it('gives the same sequence for the same seed', () => {
    expect(draw('seed-a', 20)).toEqual(draw('seed-a', 20));
    expect(draw(42, 20)).toEqual(draw(42, 20));
  });

  it('gives different sequences for different seeds', () => {
    expect(draw('seed-a', 20)).not.toEqual(draw('seed-b', 20));
    expect(draw(1, 20)).not.toEqual(draw(2, 20));
  });

  it('keeps floats in [0, 1) and ints in range', () => {
    const r = createGenerator('range');
    if (!r.ok) throw new Error('expected a generator');
    for (let i = 0; i < 200; i++) {
      const f = r.value.nextFloat();
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
      const k = r.value.nextInt(7);
      expect(Number.isInteger(k) && k >= 0 && k < 7).toBe(true);
    }
  });

  it('returns a ValidationError for a missing seed', () => {
    for (const bad of [undefined, null, '', Number.NaN, Number.POSITIVE_INFINITY, {}]) {
      const r = createGenerator(bad);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe('ValidationError');
        expect(r.error.details.field).toBe('seed');
      }
    }
  });

  it('returns a ValidationError when neither generator nor seed is supplied', () => {
    const r = resolveGenerator({});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('ValidationError');
  });

  it('uses a supplied generator, or builds one from a seed', () => {
    const made = createGenerator('x');
    if (!made.ok) throw new Error('expected a generator');
    const gen: SeededGenerator = made.value;
    const given = resolveGenerator({ generator: gen });
    expect(given.ok && given.value === gen).toBe(true);
    const fromSeed = resolveGenerator({ seed: 'x' });
    expect(fromSeed.ok && fromSeed.value.nextUint32()).toBe(draw('x', 1)[0]);
  });
});
