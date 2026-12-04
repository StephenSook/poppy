import fc from 'fast-check';
import { describe, it } from 'vitest';
import { resolveProxyTarget } from '../src/vite.ts';

const DEFAULT = 'http://localhost:8787';

describe('resolveProxyTarget properties', () => {
  // Feature: judge-door, Property 31
  it('Feature: judge-door, Property 31: the target follows the environment variable rule', () => {
    // **Validates: Requirements 9.2**
    fc.assert(
      fc.property(fc.option(fc.string(), { nil: undefined }), (value) => {
        const expected =
          value !== undefined && value.trim() !== '' ? value : DEFAULT;
        return resolveProxyTarget(value) === expected;
      }),
      { numRuns: 200 },
    );
  });
});
