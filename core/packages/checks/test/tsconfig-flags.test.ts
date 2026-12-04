import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertStrictErasable } from '../src/assertStrictErasable.js';

const packageRoot = resolve(import.meta.dirname, '..');
const coreRoot = resolve(packageRoot, '..', '..');

describe('assertStrictErasable', () => {
  it('accepts core/tsconfig.base.json', () => {
    expect(() => assertStrictErasable(resolve(coreRoot, 'tsconfig.base.json'))).not.toThrow();
  });

  it('accepts the checks package tsconfig', () => {
    expect(() => assertStrictErasable(resolve(packageRoot, 'tsconfig.json'))).not.toThrow();
  });

  it('rejects a tsconfig without the flags', () => {
    expect(() => assertStrictErasable(resolve(packageRoot, 'test', 'fixtures', 'loose.tsconfig.json'))).toThrow(
      /strict and erasableSyntaxOnly/,
    );
  });
});
