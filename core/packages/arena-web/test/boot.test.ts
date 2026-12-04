// @vitest-environment jsdom
import { poppyFetch } from '@poppy/api-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOOT_ERROR_TEST_ID, bootArenaClient } from '../src/index.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('bootArenaClient', () => {
  it('configures the client and leaves the container alone for a valid URL', async () => {
    const container = document.createElement('div');
    expect(bootArenaClient('https://api.example.test', container)).toBe(true);
    expect(container.children).toHaveLength(0);
    const fetchStub = vi.fn(() => Promise.resolve(new Response('{}', { status: 200 })));
    vi.stubGlobal('fetch', fetchStub);
    await poppyFetch('/v1/arenas');
    expect(fetchStub).toHaveBeenCalledWith('https://api.example.test/v1/arenas', undefined);
  });

  it.each([undefined, '', '   '])('shows a plain message and returns false for %j', (raw) => {
    const container = document.createElement('div');
    expect(bootArenaClient(raw, container)).toBe(false);
    const alert = container.querySelector(`[data-testid="${BOOT_ERROR_TEST_ID}"]`);
    expect(alert?.getAttribute('role')).toBe('alert');
    expect(alert?.textContent).toContain('VITE_API_BASE_URL is not set');
  });

  it('shows an invalid-address message for a non-http URL and leaves the client unconfigured', async () => {
    const container = document.createElement('div');
    expect(bootArenaClient('ftp://x.example.test', container)).toBe(false);
    expect(container.textContent).toContain('not a valid http or https address');
    await expect(poppyFetch('/v1/arenas')).rejects.toMatchObject({ name: 'ApiConfigError' });
  });
});
