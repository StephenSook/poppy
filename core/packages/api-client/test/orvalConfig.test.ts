import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import orvalConfig, { buildOrvalConfig } from '../orval.config.ts';

const packageJson = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

describe('orval config', () => {
  const projects = buildOrvalConfig();

  it('exports the same projects as the default config', () => {
    expect(orvalConfig).toEqual(projects);
  });

  it('reads the contract openapi.json from the sibling package', () => {
    expect(projects.hooks.input).toEqual({ target: '../contract/openapi.json' });
    expect(projects.zod.input).toEqual({ target: '../contract/openapi.json' });
  });

  it('generates react-query hooks over fetch with the poppyFetch mutator and mock false', () => {
    const output = projects.hooks.output;
    expect(typeof output).toBe('object');
    if (typeof output !== 'object' || output === undefined) throw new Error('hooks output missing');
    expect(output.client).toBe('react-query');
    expect(output.httpClient).toBe('fetch');
    expect(output.mock).toBe(false);
    expect(output.override?.mutator).toMatchObject({ name: 'poppyFetch' });
  });

  it('generates zod schemas with version 4 and no mock', () => {
    const output = projects.zod.output;
    if (typeof output !== 'object' || output === undefined) throw new Error('zod output missing');
    expect(output.client).toBe('zod');
    expect(output.mock).toBe(false);
    expect(output.override?.zod?.version).toBe(4);
  });

  it('generates one zod schema per HTTP status so error bodies get schemas', () => {
    const output = projects.zod.output;
    if (typeof output !== 'object' || output === undefined) throw new Error('zod output missing');
    expect(output.override?.zod?.generateEachHttpStatus).toBe(true);
  });

  it('has no msw or faker anywhere in package.json or the config', () => {
    const manifestText = JSON.stringify(packageJson);
    expect(manifestText).not.toMatch(/msw|faker/i);
    const configText = readFileSync(new URL('../orval.config.ts', import.meta.url), 'utf8');
    expect(configText).not.toMatch(/msw|faker/i);
    expect(configText).not.toMatch(/mock:\s*true/);
  });

  it('declares the generate:client script', () => {
    const scripts = packageJson['scripts'] as Record<string, string>;
    expect(scripts['generate:client']).toBe('node --experimental-strip-types scripts/regenerate.ts');
  });

  it('scopes the prettier config to the generated output', () => {
    const rc = JSON.parse(readFileSync(new URL('../.prettierrc', import.meta.url), 'utf8')) as {
      overrides: { files: string }[];
    };
    expect(rc.overrides.map((o) => o.files)).toEqual(['src/generated/**/*.ts']);
    expect(Object.keys(rc)).toEqual(['overrides']);
  });
});
