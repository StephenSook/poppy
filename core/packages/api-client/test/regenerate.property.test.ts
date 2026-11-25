import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { RegenerateError, describeOpenApiProblem, regenerate } from '../scripts/regenerate.ts';
import { snapshotTree } from './helpers/snapshot.ts';

const validDoc = {
  openapi: '3.1.0',
  info: { title: 'fixture', version: '1.0.0' },
  paths: {},
};

type Mode =
  | { kind: 'missing' }
  | { kind: 'invalid-json'; text: string }
  | { kind: 'invalid-openapi'; doc: unknown }
  | { kind: 'generator-throws'; message: string; failOn: 'hooks' | 'zod' };

const notJson = fc.string({ maxLength: 40 }).filter((text) => {
  try {
    JSON.parse(text);
    return false;
  } catch {
    return true;
  }
});

const badDoc = fc.oneof(
  fc.jsonValue().filter((value) => describeOpenApiProblem(value) !== undefined),
  fc.constantFrom(
    {},
    [],
    null,
    { ...validDoc, openapi: undefined },
    { ...validDoc, openapi: 3 },
    { ...validDoc, openapi: '2.0' },
    { ...validDoc, info: undefined },
    { ...validDoc, info: { title: 'x' } },
    { ...validDoc, paths: [] },
    { ...validDoc, paths: { '/a': 'nope' } },
    { ...validDoc, components: 'nope' },
  ),
);

const modes: fc.Arbitrary<Mode> = fc.oneof(
  fc.constant<Mode>({ kind: 'missing' }),
  notJson.map((text): Mode => ({ kind: 'invalid-json', text })),
  badDoc.map((doc): Mode => ({ kind: 'invalid-openapi', doc })),
  fc
    .record({
      message: fc.string({ maxLength: 30 }),
      failOn: fc.constantFrom<'hooks' | 'zod'>('hooks', 'zod'),
    })
    .map(({ message, failOn }): Mode => ({ kind: 'generator-throws', message, failOn })),
);

const existingFiles = fc.uniqueArray(
  fc.record({
    name: fc.stringMatching(/^[a-z]{1,6}\.ts$/),
    content: fc.string({ maxLength: 60 }),
  }),
  { selector: (file) => file.name, maxLength: 4 },
);

describe('regenerate failure safety', () => {
  it('Feature: web-foundation, Property 9: generator failure leaves existing client files untouched', {
    timeout: 120_000,
  }, async () => {
    await fc.assert(
      fc.asyncProperty(modes, existingFiles, async (mode, files) => {
        const root = await mkdtemp(join(tmpdir(), 'poppy-p9-'));
        try {
          const outDir = join(root, 'generated');
          await mkdir(outDir);
          for (const file of files) await writeFile(join(outDir, file.name), file.content);
          const contract = join(root, 'contract.json');
          if (mode.kind === 'invalid-json') await writeFile(contract, mode.text);
          else if (mode.kind === 'invalid-openapi') {
            await writeFile(contract, JSON.stringify(mode.doc) ?? 'null');
          } else if (mode.kind === 'generator-throws') {
            await writeFile(contract, JSON.stringify(validDoc));
          }
          const before = await snapshotTree(root);

          let projectsRun = 0;
          const runOrval =
            mode.kind === 'generator-throws'
              ? async (options: { output?: unknown }): Promise<void> => {
                  projectsRun += 1;
                  const output = options.output as { target: string };
                  const isHooks = output.target.endsWith('hooks.ts');
                  if ((mode.failOn === 'hooks') === isHooks) throw new Error(mode.message);
                  // The other project succeeds and writes into the scratch folder first.
                  await mkdir(dirname(output.target), { recursive: true });
                  await writeFile(output.target, 'export const partial = 1;\n');
                }
              : undefined;

          const error = await regenerate({
            contractPath: contract,
            outDir,
            ...(runOrval === undefined ? {} : { runOrval }),
          }).then(
            () => undefined,
            (caught: unknown) => caught,
          );

          expect(error).toBeInstanceOf(RegenerateError);
          if (mode.kind === 'generator-throws') expect(projectsRun).toBeGreaterThan(0);
          expect(await snapshotTree(root)).toEqual(before);
        } finally {
          await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe('describeOpenApiProblem', () => {
  it('accepts a minimal valid document', () => {
    expect(describeOpenApiProblem(validDoc)).toBeUndefined();
  });
});
