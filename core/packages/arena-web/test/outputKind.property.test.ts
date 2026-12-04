import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ArenaConfigError, validateArenaConfig } from '../src/index.ts';
import type { ArenaConfig } from '../src/index.ts';

const base = { heading: 'A heading', statusLine: 'A status line' };

function outcome(outputKind: unknown): 'ok' | 'outputKind' | 'other' {
  try {
    validateArenaConfig({ ...base, outputKind } as unknown as ArenaConfig);
    return 'ok';
  } catch (error) {
    if (error instanceof ArenaConfigError && error.field === 'outputKind') return 'outputKind';
    return 'other';
  }
}

describe('Feature: vote-ui, Property 1: outputKind validation is total and precise', () => {
  // **Validates: Requirements 1.4, 1.5, 1.6**
  it('Feature: vote-ui, Property 1: accepts exactly "html" and "text"', () => {
    expect(outcome('html')).toBe('ok');
    expect(outcome('text')).toBe('ok');
  });

  it('Feature: vote-ui, Property 1: any other value throws ArenaConfigError on outputKind', () => {
    const other = fc.oneof(
      fc.string().filter((s) => s !== 'html' && s !== 'text'),
      fc.constantFrom('HTML', 'Text', ' html', 'text ', 'html\n', ''),
      fc.constantFrom(undefined, null, 0, 1, true, false, {}, [], ['html'], ['text']),
      fc.anything().filter((v) => v !== 'html' && v !== 'text'),
    );
    fc.assert(
      fc.property(other, (value) => {
        expect(outcome(value)).toBe('outputKind');
      }),
      { numRuns: 200 },
    );
  });

  it('Feature: vote-ui, Property 1: a config with no outputKind key throws on outputKind', () => {
    expect(() => {
      validateArenaConfig(base as unknown as ArenaConfig);
    }).toThrow(ArenaConfigError);
    try {
      validateArenaConfig(base as unknown as ArenaConfig);
    } catch (error) {
      expect((error as ArenaConfigError).field).toBe('outputKind');
    }
  });
});
