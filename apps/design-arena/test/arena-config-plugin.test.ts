import { assertArenaConfig } from '@poppy/arena-web/vite';
import { describe, expect, it } from 'vitest';
import { arenaConfig } from '../arena.config.ts';

describe('design arena config', () => {
  it('passes the shared Arena_Config check', () => {
    expect(() => {
      assertArenaConfig(arenaConfig, '@poppy/app-design');
    }).not.toThrow();
  });
});
