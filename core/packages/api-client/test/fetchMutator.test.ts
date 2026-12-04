import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertStrictErasable } from '../../checks/src/assertStrictErasable.js';
import { ApiConfigError, configureApiClient, parseBaseUrl, poppyFetch } from '../src/index.ts';

const packageRoot = resolve(import.meta.dirname, '..');

let fetchStub: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchStub = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
  vi.stubGlobal('fetch', fetchStub);
  try {
    configureApiClient('');
  } catch {
    // leaves the client unconfigured
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api-client package tsconfig', () => {
  it('resolves strict and erasableSyntaxOnly', () => {
    expect(() => assertStrictErasable(resolve(packageRoot, 'tsconfig.json'))).not.toThrow();
  });
});

describe('parseBaseUrl', () => {
  const invalid: Array<[string, unknown, 'missing' | 'invalid']> = [
    ['relative path', '/relative', 'invalid'],
    ['ftp scheme', 'ftp://host', 'invalid'],
    ['file scheme', 'file:///x', 'invalid'],
    ['javascript scheme', 'javascript:alert(1)', 'invalid'],
    ['query string', 'https://host/api?x=1', 'invalid'],
    ['credentials', 'https://user:pw@host/api', 'invalid'],
    ['empty', '', 'missing'],
    ['whitespace', '   ', 'missing'],
    ['undefined', undefined, 'missing'],
  ];
  it.each(invalid)('rejects %s', (_name, raw, reason) => {
    try {
      parseBaseUrl(raw);
    } catch (error) {
      expect(error).toBeInstanceOf(ApiConfigError);
      expect((error as ApiConfigError).reason).toBe(reason);
      return;
    }
    throw new Error('expected parseBaseUrl to throw');
  });

  it('accepts an https base with a path', () => {
    expect(parseBaseUrl('https://host/api').href).toBe('https://host/api');
  });
});

describe('poppyFetch', () => {
  it.each([
    ['https://host/api', '/v1/health'],
    ['https://host/api/', '/v1/health'],
    ['https://host/api', 'v1/health'],
    ['https://host/api/', 'v1/health'],
  ])('joins base %s and path %s', async (base, path) => {
    configureApiClient(base);
    await poppyFetch(path);
    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(fetchStub.mock.calls[0]?.[0]).toBe('https://host/api/v1/health');
  });

  it('rejects with ApiConfigError and never calls fetch when unconfigured', async () => {
    await expect(poppyFetch('/v1/health')).rejects.toBeInstanceOf(ApiConfigError);
    expect(fetchStub).toHaveBeenCalledTimes(0);
  });

  it('returns parsed JSON and calls the joined URL once when configured', async () => {
    configureApiClient('https://host/api');
    const result = await poppyFetch<{ ok: boolean }>('/v1/health?x=1');
    expect(result).toEqual({ ok: true });
    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(fetchStub.mock.calls[0]?.[0]).toBe('https://host/api/v1/health?x=1');
  });

  it('leaves the client unconfigured after a failed reconfigure', async () => {
    configureApiClient('https://host/api');
    expect(() => configureApiClient('ftp://host')).toThrow(ApiConfigError);
    await expect(poppyFetch('/v1/health')).rejects.toBeInstanceOf(ApiConfigError);
    expect(fetchStub).toHaveBeenCalledTimes(0);
  });
});
