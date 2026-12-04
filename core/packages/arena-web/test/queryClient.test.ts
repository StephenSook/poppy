import { describe, expect, it, vi } from 'vitest';
import { createArenaQueryClient } from '../src/index.ts';
import { buildProblem, clientErrorForProblem } from './fixtures/problems.ts';

/** Runs a query whose function always throws `error`; returns how many times it ran. */
async function runCount(error: unknown): Promise<number> {
  const client = createArenaQueryClient();
  const queryFn = vi.fn(() => Promise.reject(error as Error));
  await client.fetchQuery({ queryKey: ['t'], queryFn, retryDelay: 0 }).catch(() => undefined);
  client.clear();
  return queryFn.mock.calls.length;
}

describe('createArenaQueryClient', () => {
  it('does not retry a 404 problem', async () => {
    const error = await clientErrorForProblem(buildProblem('not-found', 'req-q-1', {}));
    expect(await runCount(error)).toBe(1);
  });

  it('does not retry a 401 problem', async () => {
    const error = await clientErrorForProblem(buildProblem('unauthorized', 'req-q-2', {}));
    expect(await runCount(error)).toBe(1);
  });

  it('retries a 503 problem twice', async () => {
    const error = await clientErrorForProblem(
      buildProblem('dependency-unavailable', 'req-q-3', { dependency: 'database' }),
    );
    expect(await runCount(error)).toBe(3);
  });

  it('retries a network TypeError twice', async () => {
    expect(await runCount(new TypeError('Failed to fetch'))).toBe(3);
  });

  it('keeps mutations at no retry', () => {
    expect(createArenaQueryClient().getDefaultOptions().mutations?.retry).toBe(false);
  });
});
