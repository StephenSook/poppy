import { describe, expect, it } from 'vitest';
import { readEntryParams } from '../src/lib/entryParams.ts';

describe('readEntryParams', () => {
  it.each(['0e0', '-0', 'true'])('keeps the code %s as the exact string', (value) => {
    expect(readEntryParams(`?code=${value}`).code).toBe(value);
  });

  it('keeps a round that looks like a number', () => {
    expect(readEntryParams('?code=abc&round=0e0')).toEqual({ code: 'abc', round: '0e0' });
  });

  it('takes the first value when a key repeats', () => {
    expect(readEntryParams('?code=first&code=second').code).toBe('first');
  });

  it('returns null for an absent key and for an empty query', () => {
    expect(readEntryParams('')).toEqual({ code: null, round: null });
    expect(readEntryParams('?round=r1').code).toBeNull();
  });
});
