import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  ENGINE_ERROR_CODES,
  engineError,
  type Ballot,
  type PairView,
  type PrivateMapping,
  type Result,
} from './index.js';

describe('shared types', () => {
  it('lists the seven error codes', () => {
    expect([...ENGINE_ERROR_CODES]).toEqual([
      'PlanError',
      'ValidationError',
      'SeatError',
      'ConflictError',
      'ExclusionError',
      'VerdictGateError',
      'HeldOutError',
    ]);
  });

  it('builds an error value with code, message and details', () => {
    const e = engineError('PlanError', 'bad plan', { seats: 0 });
    expect(e).toEqual({ code: 'PlanError', message: 'bad plan', details: { seats: 0 } });
  });

  it('narrows Result on ok', () => {
    const r: Result<number, string> = { ok: true, value: 1 };
    if (r.ok) expectTypeOf(r.value).toBeNumber();
    expect(r.ok).toBe(true);
  });

  it('keeps PairView and PrivateMapping separate', () => {
    expectTypeOf<PairView>().not.toHaveProperty('left');
    expectTypeOf<PairView>().not.toHaveProperty('right');
    expectTypeOf<PairView>().not.toEqualTypeOf<PrivateMapping>();
    expectTypeOf<PrivateMapping>().not.toHaveProperty('leftOutput');
  });

  it('Ballot carries the server-filled fields', () => {
    expectTypeOf<Ballot>().toHaveProperty('seatId');
    expectTypeOf<Ballot>().toHaveProperty('evidenceClass');
    expectTypeOf<Ballot['choice']>().toEqualTypeOf<'left' | 'right' | 'tie'>();
  });
});
