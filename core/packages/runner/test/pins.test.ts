import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

interface Manifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function readManifest(relative: string): Manifest {
  return JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8')) as Manifest;
}

const runner = readManifest('../package.json');
const api = readManifest('../../../services/api/package.json');

/** Requirement 5.3: the whole runtime dependency set. */
const RUNTIME_ALLOW_LIST = [
  '@anthropic-ai/sdk',
  '@aws-sdk/client-s3',
  '@aws-sdk/client-ssm',
  '@poppy/contract',
  '@poppy/db',
  'drizzle-orm',
  'zod',
];

describe('runner dependency pins', () => {
  it('pins @anthropic-ai/sdk at 1.11.0 with no range', () => {
    expect(runner.dependencies?.['@anthropic-ai/sdk']).toBe('1.11.0');
  });

  it('pins @aws-sdk/client-ssm at 3.1173.0 with no range', () => {
    expect(runner.dependencies?.['@aws-sdk/client-ssm']).toBe('3.1173.0');
  });

  it('uses the @aws-sdk/client-s3 version of core/services/api', () => {
    const apiVersion = api.dependencies?.['@aws-sdk/client-s3'];
    expect(apiVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(runner.dependencies?.['@aws-sdk/client-s3']).toBe(apiVersion);
  });

  it('pins zod at the version @poppy/contract pins', () => {
    const contract = readManifest('../../contract/package.json');
    expect(runner.dependencies?.zod).toBe(contract.dependencies?.zod);
  });

  it('pins drizzle-orm at 0.45.4, the version @poppy/db pins', () => {
    const db = readManifest('../../db/package.json');
    expect(runner.dependencies?.['drizzle-orm']).toBe('0.45.4');
    expect(runner.dependencies?.['drizzle-orm']).toBe(db.dependencies?.['drizzle-orm']);
  });

  it('takes the workspace packages by workspace:*', () => {
    expect(runner.dependencies?.['@poppy/db']).toBe('workspace:*');
    expect(runner.dependencies?.['@poppy/contract']).toBe('workspace:*');
  });

  it('has exactly the allow-listed runtime dependencies', () => {
    expect(Object.keys(runner.dependencies ?? {}).sort()).toEqual([...RUNTIME_ALLOW_LIST].sort());
  });

  it('uses no range on any runtime dependency', () => {
    for (const [name, specifier] of Object.entries(runner.dependencies ?? {})) {
      if (specifier === 'workspace:*') continue;
      expect(specifier, name).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });
});
