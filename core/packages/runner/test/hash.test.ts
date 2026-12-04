import { describe, expect, it } from 'vitest';
import { canonicalJson, sha256Hex } from '../src/hash';
import { computeHarnessRef } from '../src/manifest/harness-ref';

describe('canonicalJson', () => {
  it('does not depend on key order, at any depth', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
  });

  it('leaves out undefined members and keeps array order', () => {
    expect(canonicalJson({ a: undefined, b: [2, 1, { z: undefined, y: null }] })).toBe('{"b":[2,1,{"y":null}]}');
  });
});

describe('sha256Hex', () => {
  it('matches a known vector', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});

describe('computeHarnessRef', () => {
  it('hashes the canonical JSON of { steps } and matches a fixed value', () => {
    const definition = { steps: [{ system: 'S', user: 'U {{task}}' }] };
    const expected = sha256Hex('{"steps":[{"system":"S","user":"U {{task}}"}]}');
    expect(computeHarnessRef(definition)).toBe(expected);
    expect(computeHarnessRef(definition)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes when steps are reordered', () => {
    const a = { steps: [{ system: '', user: 'a' }, { system: '', user: 'b' }] };
    const b = { steps: [{ system: '', user: 'b' }, { system: '', user: 'a' }] };
    expect(computeHarnessRef(a)).not.toBe(computeHarnessRef(b));
  });
});
