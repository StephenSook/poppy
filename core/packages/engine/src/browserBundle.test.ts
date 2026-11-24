import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import type { BuildFailure, Message } from 'esbuild';
import { describe, expect, it } from 'vitest';

const ENTRY = fileURLToPath(new URL('./browser.ts', import.meta.url));

interface Bundled {
  errors: Message[];
  text: string;
  imports: string[];
}

function isBuildFailure(e: unknown): e is BuildFailure {
  return typeof e === 'object' && e !== null && Array.isArray((e as { errors?: unknown }).errors);
}

/** Bundles the browser entry in memory, for the browser platform, and never writes a file. */
async function bundleBrowserEntry(): Promise<Bundled> {
  try {
    const result = await build({
      entryPoints: [ENTRY],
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
  it('bundles @poppy/engine/browser with no error and no node: import', async () => {
    const out = await bundleBrowserEntry();
    expect(out.errors.map((m) => m.text)).toEqual([]);
    expect(out.text.length).toBeGreaterThan(0);
    expect(out.imports.filter((p) => p.startsWith('node:'))).toEqual([]);
    expect(out.text).not.toMatch(/["']node:/);
  });
});
