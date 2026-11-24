import { describe, expect, it } from 'vitest';
import { countedRoundSeed, createPracticeGenerator, practiceSeed } from './seeds.js';
import type { CountedRoundSeed, PracticeSeed } from './seeds.js';

function counted(value: string | number): CountedRoundSeed {
  const r = countedRoundSeed(value);
  if (!r.ok) throw new Error('setup');
  return r.value;
}
function practice(value: string | number): PracticeSeed {
  const r = practiceSeed(value);
  if (!r.ok) throw new Error('setup');
  return r.value;
}

describe('seed kinds', () => {
  it('rejects a practice seed equal to a counted-round seed', () => {
    const result = createPracticeGenerator(practice('same'), [counted('other'), counted('same')]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('ValidationError');
  });

  it('rejects a numeric practice seed equal to a numeric counted-round seed', () => {
    const p = practiceSeed(42);
    const c = countedRoundSeed(42);
    expect(p.ok).toBe(true);
    expect(c.ok).toBe(true);
    if (!p.ok || !c.ok) return;
    const result = createPracticeGenerator(p.value, [c.value]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('ValidationError');
      expect(result.error.details).toEqual({ field: 'practiceSeed' });
    }
  });

  it('accepts a distinct practice seed and is deterministic', () => {
    const a = createPracticeGenerator(practice('p'), [counted('c')]);
    const b = createPracticeGenerator(practice('p'));
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(a.value.nextUint32()).toBe(b.value.nextUint32());
  });

  it('rejects a missing seed when branding', () => {
    for (const make of [countedRoundSeed, practiceSeed]) {
      const r = make(undefined);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('ValidationError');
    }
  });

  it('keeps the two brands apart at the type level', () => {
    const c = counted('x');
    const p = practice('y');
    // @ts-expect-error a counted-round seed is not a practice seed
    createPracticeGenerator(c);
    // @ts-expect-error a practice seed is not a counted-round seed
    createPracticeGenerator(p, [p]);
    // @ts-expect-error a plain string is not a practice seed
    createPracticeGenerator('plain');
    const asCounted: CountedRoundSeed = c;
    expect(asCounted).toBe(c);
  });
});
