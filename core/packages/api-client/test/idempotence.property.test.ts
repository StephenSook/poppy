import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { regenerate } from '../scripts/regenerate.ts';
import { withSiblingOutDir } from './helpers/siblingOutDir.ts';
import { snapshotTree } from './helpers/snapshot.ts';

type PathItem = Record<string, unknown>;
interface Doc {
  paths: Record<string, PathItem>;
  [key: string]: unknown;
}

const contractUrl = new URL('../../contract/openapi.json', import.meta.url);
const shipped = JSON.parse(await readFile(contractUrl, 'utf8')) as Doc;

const METHODS = ['get', 'put', 'post', 'delete', 'patch'];
const shippedOperations = Object.entries(shipped.paths).flatMap(([route, item]) =>
  Object.keys(item)
    .filter((key) => METHODS.includes(key))
    .map((method) => ({ route, method })),
);

/** A small valid document: one to three of the shipped operations, in a generated order. */
const subsetDocs = fc
  .shuffledSubarray(shippedOperations, { minLength: 1, maxLength: 3 })
  .chain((ops) => fc.shuffledSubarray(ops, { minLength: ops.length, maxLength: ops.length }))
  .map((ops): Doc => {
    const paths: Record<string, PathItem> = {};
    for (const { route, method } of ops) {
      const source = shipped.paths[route] as PathItem;
      paths[route] = { ...(paths[route] ?? {}), [method]: source[method] };
    }
    return { ...shipped, paths };
  });

describe('client generation properties', () => {
  it('Feature: web-foundation, Property 8: client generation is idempotent', {
    timeout: 3_600_000,
  }, async () => {
    const root = await mkdtemp(join(tmpdir(), 'poppy-p8-'));
    try {
      await fc.assert(
        fc.asyncProperty(subsetDocs, async (doc) => {
          const contractPath = join(root, 'contract.json');
          await writeFile(contractPath, JSON.stringify(doc));
          const run = (): Promise<Record<string, string>> =>
            withSiblingOutDir(async (outDir) => {
              await regenerate({ contractPath, outDir });
              return snapshotTree(outDir);
            });
          const first = await run();
          const second = await run();
          expect(Object.keys(first).sort()).toEqual(['hooks.ts', 'zod.ts']);
          expect(second).toEqual(first);
          const hooks = Buffer.from(first['hooks.ts'] ?? '', 'hex').toString('utf8');
          for (const route of Object.keys(doc.paths)) {
            for (const method of Object.keys(doc.paths[route] as PathItem)) {
              const name = method + route.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
              expect(hooks).toContain(`export const ${name} =`);
            }
          }
        }),
        { numRuns: 100 },
      );
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
