import { describe, expect, it } from 'vitest';
import { loadEnvelope, type EnvelopeDb } from '../../src/envelope/load';
import { EnvelopeMismatchError, EnvelopeMissingError } from '../../src/errors';

const good = { model: 'claude-sonnet-5-5', effort: 'high', max_tokens: 100, output_instruction: 'Be brief.' };

function dbOf(stored: unknown, arenaKind = 'arena-a'): EnvelopeDb {
  return { findEnvelopeByHash: async () => (stored === undefined ? undefined : { envelope: stored, arenaKind }) };
}

describe('loadEnvelope', () => {
  it('loads an exact envelope', async () => {
    const loaded = await loadEnvelope(dbOf(good), 'h1');
    expect(loaded.envelope).toEqual(good);
    expect(loaded.envelopeHash).toBe('h1');
    expect(loaded.arenaKind).toBe('arena-a');
  });

  it('refuses an empty arena_kind and names only the field', async () => {
    const err = await loadEnvelope(dbOf(good, ''), 'h').catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(EnvelopeMismatchError);
    expect((err as Error).message).toContain('arena_kind');
  });

  it('refuses a missing envelope', async () => {
    await expect(loadEnvelope(dbOf(undefined), 'h')).rejects.toThrow(EnvelopeMissingError);
  });

  it('refuses a wrong model', async () => {
    await expect(loadEnvelope(dbOf({ ...good, model: 'other' }), 'h')).rejects.toThrow(EnvelopeMismatchError);
  });

  it('refuses an extra field and names it', async () => {
    const err = await loadEnvelope(dbOf({ ...good, temperature: 0 }), 'h').catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(EnvelopeMismatchError);
    expect((err as Error).message).toContain('temperature');
  });

  it('refuses a missing field and names it', async () => {
    const { effort: _effort, ...rest } = good;
    const err = await loadEnvelope(dbOf(rest), 'h').catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(EnvelopeMismatchError);
    expect((err as Error).message).toContain('effort');
  });
});
