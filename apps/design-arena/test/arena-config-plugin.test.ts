import { ArenaConfigError } from '@poppy/arena-web';
import { describe, expect, it } from 'vitest';
import { arenaConfigPlugin, assertArenaConfig } from '../arena-config-plugin.ts';
import { arenaConfig } from '../arena.config.ts';

const PACKAGE = '@poppy/app-design';

function runBuildStart(plugin: ReturnType<typeof arenaConfigPlugin>): void {
  const hook = plugin.buildStart;
  if (typeof hook !== 'function') throw new Error('plugin has no buildStart function');
  (hook as () => void).call({});
}

function catchError(fn: () => void): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('arena config plugin', () => {
  it('passes the real config', () => {
    expect(() => {
      runBuildStart(arenaConfigPlugin(arenaConfig, PACKAGE));
    }).not.toThrow();
  });

  it('throws ArenaConfigError naming the heading field for an empty heading', () => {
    const error = catchError(() => {
      runBuildStart(arenaConfigPlugin({ heading: '', statusLine: 'A status line' }, PACKAGE));
    });
    expect(error).toBeInstanceOf(ArenaConfigError);
    expect((error as ArenaConfigError).field).toBe('heading');
    expect((error as ArenaConfigError).message).toContain('"heading"');
    expect((error as ArenaConfigError).message).toContain(PACKAGE);
  });

  it('throws ArenaConfigError naming the statusLine field for a missing status line', () => {
    const broken = { heading: 'A heading' } as unknown as typeof arenaConfig;
    const error = catchError(() => {
      runBuildStart(arenaConfigPlugin(broken, PACKAGE));
    });
    expect(error).toBeInstanceOf(ArenaConfigError);
    expect((error as ArenaConfigError).field).toBe('statusLine');
    expect((error as ArenaConfigError).message).toContain('"statusLine"');
  });

  it('assertArenaConfig accepts a valid config', () => {
    expect(() => {
      assertArenaConfig(arenaConfig, PACKAGE);
    }).not.toThrow();
  });
});
