import { describe, expect, it } from 'vitest';
import { depsFromEnv } from '../src/config.ts';
import { DEFAULT_SEAT_TTL_MS } from '../src/deps.ts';

const base = { DATABASE_URL: 'postgres://user@localhost:5432/example' };

function seatTtl(value: string | undefined): number {
  const env: NodeJS.ProcessEnv = value === undefined ? { ...base } : { ...base, SEAT_TTL_MS: value };
  return depsFromEnv(env).seatTtlMs;
}

describe('depsFromEnv SEAT_TTL_MS', () => {
  it('keeps the default when unset', () => {
    expect(seatTtl(undefined)).toBe(DEFAULT_SEAT_TTL_MS);
  });

  it('keeps the default when empty', () => {
    expect(seatTtl('')).toBe(DEFAULT_SEAT_TTL_MS);
  });

  it('accepts a valid value and both bounds', () => {
    expect(seatTtl('3600000')).toBe(3_600_000);
    expect(seatTtl('60000')).toBe(60_000);
    expect(seatTtl('86400000')).toBe(86_400_000);
  });

  it.each([
    ['below the minimum', '59999'],
    ['above the maximum', '86400001'],
    ['not a number', 'abc'],
    ['a decimal', '90000.5'],
  ])('throws an error naming SEAT_TTL_MS: %s', (_label, value) => {
    expect(() => seatTtl(value)).toThrow(/SEAT_TTL_MS/);
  });
});
