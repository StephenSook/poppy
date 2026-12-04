import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertStrictErasable } from '../../checks/src/assertStrictErasable.js';
import { ArenaConfigError, validateArenaConfig } from '../src/index.ts';
import type { ArenaConfig } from '../src/index.ts';

const packageRoot = resolve(import.meta.dirname, '..');

const valid: ArenaConfig = { heading: 'A heading', statusLine: 'A status line', outputKind: 'html' };

function failure(config: unknown): ArenaConfigError {
  try {
    validateArenaConfig(config as ArenaConfig);
  } catch (error) {
    expect(error).toBeInstanceOf(ArenaConfigError);
    return error as ArenaConfigError;
  }
  throw new Error('expected validateArenaConfig to throw');
}

describe('arena-web package tsconfig', () => {
  it('resolves strict and erasableSyntaxOnly', () => {
    expect(() => assertStrictErasable(resolve(packageRoot, 'tsconfig.json'))).not.toThrow();
  });
});

describe('validateArenaConfig', () => {
  it('accepts a valid pair', () => {
    expect(() => validateArenaConfig(valid)).not.toThrow();
  });

  it('accepts the maximum lengths', () => {
    expect(() => validateArenaConfig({ ...valid, heading: 'h'.repeat(80), statusLine: 's'.repeat(160) })).not.toThrow();
  });

  it('names heading when it is missing', () => {
    expect(failure({ statusLine: 'ok', outputKind: 'html' }).field).toBe('heading');
  });

  it('names statusLine when it is missing', () => {
    expect(failure({ heading: 'ok', outputKind: 'html' }).field).toBe('statusLine');
  });

  it('names heading when it is empty', () => {
    expect(failure({ ...valid, heading: '' }).field).toBe('heading');
  });

  it('names statusLine when it is empty', () => {
    expect(failure({ ...valid, statusLine: '' }).field).toBe('statusLine');
  });

  it('names heading when it is only whitespace', () => {
    expect(failure({ ...valid, heading: ' \t\n ' }).field).toBe('heading');
  });

  it('names statusLine when it is only whitespace', () => {
    expect(failure({ ...valid, statusLine: '   ' }).field).toBe('statusLine');
  });

  it('names heading when it has 81 characters', () => {
    expect(failure({ ...valid, heading: 'h'.repeat(81) }).field).toBe('heading');
  });

  it('names statusLine when it has 161 characters', () => {
    expect(failure({ ...valid, statusLine: 's'.repeat(161) }).field).toBe('statusLine');
  });

  it('names outputKind when it is missing or not html or text', () => {
    expect(failure({ heading: 'ok', statusLine: 'ok' }).field).toBe('outputKind');
    expect(failure({ ...valid, outputKind: 'markdown' }).field).toBe('outputKind');
  });

  it('accepts an absent arenaKind and a trimmed non-empty one', () => {
    expect(() => validateArenaConfig(valid)).not.toThrow();
    expect(() => validateArenaConfig({ ...valid, arenaKind: 'design' })).not.toThrow();
  });

  it('names arenaKind when it is empty, whitespace-padded or not a string', () => {
    for (const bad of ['', ' ', ' design', 'design ', 'a\n', 7, null, {}]) {
      expect(failure({ ...valid, arenaKind: bad }).field).toBe('arenaKind');
    }
  });
});
