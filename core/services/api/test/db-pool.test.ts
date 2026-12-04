import type pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDsqlPool, createPool } from '../src/db.js';

const pools: Array<{ name: string; make: () => pg.Pool }> = [
  { name: 'createPool', make: () => createPool('postgres://user:pw@db.example.invalid:5432/x') },
  {
    name: 'createDsqlPool',
    make: () =>
      createDsqlPool(
        { endpoint: 'db.example.invalid', user: 'admin', region: 'us-east-1' },
        () => Promise.resolve('fake-token'),
      ),
  },
];

describe.each(pools)('$name', ({ make }) => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('listens for pool errors, logs only the code, and sets the idle timeout', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const pool = make();
    try {
      expect(pool.listenerCount('error')).toBeGreaterThanOrEqual(1);
      expect((pool as unknown as { options: { idleTimeoutMillis: number; max: number } }).options).toMatchObject({
        idleTimeoutMillis: 10000,
        max: 5,
      });

      const error = Object.assign(
        new Error('terminating connection due to administrator command at pw db.example.invalid'),
        { code: '57P01' },
      );
      expect(() => pool.emit('error', error)).not.toThrow();

      expect(warn).toHaveBeenCalledTimes(1);
      const text = String(warn.mock.calls[0]?.join(' '));
      expect(text).toContain('57P01');
      expect(text).not.toContain('pw');
      expect(text).not.toContain('db.example.invalid');
    } finally {
      await pool.end();
    }
  });
});
