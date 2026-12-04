import { describe, expect, it } from 'vitest';
import { ArenaConfigError } from '../src/arenaConfig.ts';
import { arenaConfigPlugin, assertArenaConfig } from '../src/vite.ts';

const PACKAGE = '@poppy/example-app';
const VALID = { heading: 'A heading', statusLine: 'A status line', outputKind: 'text' } as const;

function catchError(fn: () => void): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('arena config plugin', () => {
  it('passes a valid config', () => {
    expect(() => {
      arenaConfigPlugin(VALID, PACKAGE).buildStart();
    }).not.toThrow();
  });

  it('throws ArenaConfigError naming the heading field for an empty heading', () => {
    const error = catchError(() => {
      arenaConfigPlugin({ ...VALID, heading: '' }, PACKAGE).buildStart();
    });
    expect(error).toBeInstanceOf(ArenaConfigError);
    expect((error as ArenaConfigError).field).toBe('heading');
    expect((error as ArenaConfigError).message).toContain('"heading"');
    expect((error as ArenaConfigError).message).toContain(PACKAGE);
  });

  it('throws ArenaConfigError naming the statusLine field for a missing status line', () => {
    const broken = { heading: 'A heading' } as unknown as typeof VALID;
    const error = catchError(() => {
      arenaConfigPlugin(broken, PACKAGE).buildStart();
    });
    expect(error).toBeInstanceOf(ArenaConfigError);
    expect((error as ArenaConfigError).field).toBe('statusLine');
    expect((error as ArenaConfigError).message).toContain('"statusLine"');
  });

  it('assertArenaConfig accepts a valid config', () => {
    expect(() => {
      assertArenaConfig(VALID, PACKAGE);
    }).not.toThrow();
  });
});
