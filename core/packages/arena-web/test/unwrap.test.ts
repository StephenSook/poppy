import { describe, expect, expectTypeOf, it } from 'vitest';
import { unwrap, type SuccessBody } from '../src/index.ts';

type Wrapped =
  | { data: { arenas: string[] }; status: 200; headers: Headers }
  | { data: { title: string }; status: 429; headers: Headers };

describe('unwrap', () => {
  it('returns the same object the client returned, as the success body', () => {
    const body = { arenas: ['a'] };
    const value = body as unknown as Wrapped;
    expect(unwrap(value)).toBe(body);
  });

  it('narrows the type to the success body only', () => {
    expectTypeOf<SuccessBody<Wrapped>>().toEqualTypeOf<{ arenas: string[] }>();
  });

  it('rejects null, arrays and primitives', () => {
    expect(() => unwrap(null)).toThrow(TypeError);
    expect(() => unwrap([])).toThrow(TypeError);
    expect(() => unwrap('x')).toThrow(TypeError);
  });
});
