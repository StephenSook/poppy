import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import type { BuildFailure, Message } from 'esbuild';
import { describe, expect, it } from 'vitest';

const PACKAGE_DIR = new URL('../', import.meta.url);

interface Bundled {
  errors: Message[];
  text: string;
  imports: string[];
}

function isBuildFailure(e: unknown): e is BuildFailure {
  return typeof e === 'object' && e !== null && Array.isArray((e as { errors?: unknown }).errors);
}

/** The file that package.json exports under `key`, as an absolute path. */
function exportedFile(key: string): string {
  const pkg = JSON.parse(readFileSync(new URL('package.json', PACKAGE_DIR), 'utf8')) as {
    exports?: Record<string, unknown>;
  };
  const target = pkg.exports?.[key];
  if (typeof target !== 'string') throw new Error(`package.json exports["${key}"] is not a path`);
  // Node refuses an export target that does not start with "./".
  if (!target.startsWith('./')) throw new Error(`package.json exports["${key}"] does not start with "./"`);
  return fileURLToPath(new URL(target, PACKAGE_DIR));
}

/** Bundles one entry file in memory, for the browser platform, and never writes a file. */
async function bundleEntry(entry: string): Promise<Bundled> {
  try {
    const result = await build({
      entryPoints: [entry],
      bundle: true,
      platform: 'browser',
      format: 'esm',
      write: false,
      metafile: true,
      logLevel: 'silent',
    });
    const text = result.outputFiles.map((f) => f.text).join('\n');
    const imports = Object.values(result.metafile.outputs).flatMap((o) => o.imports.map((i) => i.path));
    return { errors: result.errors, text, imports };
  } catch (e) {
    if (isBuildFailure(e)) return { errors: e.errors, text: '', imports: [] };
    throw e;
  }
}

describe('the browser entry bundles for the browser', () => {
  it('exports ./browser as src/browser.ts, a different file from the "." entry', () => {
    const browser = exportedFile('./browser');
    expect(browser).toBe(fileURLToPath(new URL('./browser.ts', import.meta.url)));
    expect(exportedFile('.')).not.toBe(browser);
  });

  it('bundles the file that @poppy/engine/browser resolves to, with no error and no node: import', async () => {
    const out = await bundleEntry(exportedFile('./browser'));
    expect(out.errors.map((m) => m.text)).toEqual([]);
    expect(out.text.length).toBeGreaterThan(0);
    expect(out.imports.filter((p) => p.startsWith('node:'))).toEqual([]);
    expect(out.text).not.toMatch(/["']node:/);
  });
});
