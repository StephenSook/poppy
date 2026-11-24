import { describe, expect, it } from 'vitest';
import { CONTRACT_PACKAGE } from '../src/index.js';

describe('contract package smoke', () => {
  it('loads the package entry', () => {
    expect(CONTRACT_PACKAGE).toBe('@poppy/contract');
  });
});
