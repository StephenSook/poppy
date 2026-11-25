import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiConfigError, configureApiClient, joinUrl, parseBaseUrl, poppyFetch } from '../src/index.ts';

let fetchStub: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchStub = vi.fn(async () => new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', fetchStub);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const segment = fc.stringMatching(/^[a-z0-9]{1,8}$/);
const segments = fc.array(segment, { minLength: 0, maxLength: 4 });
const slashes = fc.integer({ min: 0, max: 4 }).map((n) => '/'.repeat(n));

describe('url joining', () => {
  it('Feature: web-foundation, Property 12: joining yields exactly one separator', () => {
    fc.assert(
      fc.property(segments, slashes, segments, slashes, (baseSegs, baseTrail, reqSegs, reqLead) => {
        const base = parseBaseUrl(`https://host${baseSegs.map((s) => `/${s}`).join('')}${baseTrail}`);
        const request = `${reqLead}${reqSegs.join('/')}`;
        const joined = joinUrl(base, request);
        const expected = `https://host${baseSegs.map((s) => `/${s}`).join('')}/${reqSegs.join('/')}`;
        expect(joined).toBe(expected);
        expect(joined.slice('https://'.length)).not.toContain('//');
      }),
      { numRuns: 100 },
    );
  });
});

const invalidBase = fc.oneof(
  fc.constantFrom(undefined, null, 0, 42, true, {}, [], ''),
  fc.stringMatching(/^[ \t\n]{1,6}$/),
  segment.map((s) => `/${s}`),
  segment.map((s) => `${s}.example`),
  segment.map((s) => `ftp://${s}`),
  segment.map((s) => `file:///${s}`),
  segment.map((s) => `javascript:${s}`),
  segment.map((s) => `https://${s}/api?x=${s}`),
  segment.map((s) => `https://${s}/api#${s}`),
  segment.map((s) => `https://user:${s}@${s}/api`),
);

describe('base url validation', () => {
  it('Feature: web-foundation, Property 7: invalid or missing base URL is rejected before any fetch', async () => {
    await fc.assert(
      fc.asyncProperty(invalidBase, async (raw) => {
        fetchStub.mockClear();
        expect(() => configureApiClient(raw)).toThrow(ApiConfigError);
        await expect(poppyFetch('/v1/health')).rejects.toBeInstanceOf(ApiConfigError);
        expect(fetchStub).toHaveBeenCalledTimes(0);
      }),
      { numRuns: 100 },
    );
  });
});
