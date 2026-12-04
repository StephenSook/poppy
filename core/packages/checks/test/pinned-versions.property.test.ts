import fc from 'fast-check';
import { describe, it } from 'vitest';
import { validatePinnedVersion } from '../src/pinnedVersions.js';

const OPERATORS = ['^', '~', '>', '<', '*', 'x', 'X'] as const;

describe('pinned-version validator', () => {
  // **Validates: Requirements 1.2, 1.7**
  it('Feature: web-foundation, Property 1: rejects any range operator', () => {
    const declared = fc
      .tuple(
        fc.string({ maxLength: 8 }),
        fc.constantFrom(...OPERATORS),
        fc.string({ maxLength: 8 }),
      )
      .map(([a, op, b]) => a + op + b);
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z][a-z0-9-]{0,12}$/), declared, (name, value) => {
        const result = validatePinnedVersion(name, value);
        return !result.ok && result.message.includes(name);
      }),
      { numRuns: 200 },
    );
  });

  // **Validates: Requirements 1.2, 1.7**
  it('Feature: web-foundation, Property 1: rejects a valid version wrapped in text', () => {
    const version = fc
      .tuple(fc.nat(999), fc.nat(999), fc.nat(999))
      .map(([a, b, c]) => `${a}.${b}.${c}`);
    // Edges must not be digits or dots, or the wrapped text could itself be an exact version.
    const wrapper = fc.string({ minLength: 1, maxLength: 6 }).filter((s) => !/[0-9.]/.test(s));
    const wrapped = fc
      .tuple(version, fc.option(wrapper, { nil: '' }), fc.option(wrapper, { nil: '' }))
      .filter(([, prefix, suffix]) => prefix !== '' || suffix !== '')
      .map(([v, prefix, suffix]) => `${prefix}${v}${suffix}`);
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z][a-z0-9-]{0,12}$/), wrapped, (name, value) => {
        const result = validatePinnedVersion(name, value);
        return !result.ok && result.message.includes(name);
      }),
      { numRuns: 200 },
    );
  });

  // **Validates: Requirements 1.2**
  it('Feature: web-foundation, Property 1: accepts every bare MAJOR.MINOR.PATCH', () => {
    fc.assert(
      fc.property(fc.nat(9999), fc.nat(9999), fc.nat(9999), (a, b, c) => {
        return validatePinnedVersion('p', `${a}.${b}.${c}`).ok;
      }),
      { numRuns: 200 },
    );
  });
});
