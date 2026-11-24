import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { beforeAll, describe, expect, it } from 'vitest';

// Synthetic: this test reads only source structure, no fixture data.

const PACKAGE_DIR = new URL('../../', import.meta.url);

type Inputs = Record<string, { imports: { path: string }[] }>;

/** The file that package.json exports under `./browser`, as an absolute path. */
function browserEntry(): string {
  const pkg = JSON.parse(readFileSync(new URL('package.json', PACKAGE_DIR), 'utf8')) as {
    exports?: Record<string, unknown>;
  };
  const target = pkg.exports?.['./browser'];
  if (typeof target !== 'string') throw new Error('package.json exports["./browser"] is not a path');
  return fileURLToPath(new URL(target, PACKAGE_DIR));
}

const slash = (p: string): string => p.replace(/\\/g, '/');

const RATING_MODULES = [
  'src/rating/compute.ts',
  'src/rating/constants.ts',
  'src/rating/draw.ts',
  'src/rating/index.ts',
  'src/rating/percentile.ts',
  'src/rating/serialize.ts',
  'src/rating/validate.ts',
  'src/rating/winShare.ts',
];

const ABSENT_MODULES = [
  'seeds.ts',
  'sides.ts',
  'tally.ts',
  'translate.ts',
  'heldout.ts',
  'restore.ts',
  'seats.ts',
  'ballots.ts',
];

describe('the browser module graph', () => {
  let inputs: Inputs = {};
  let keys: string[] = [];

  beforeAll(async () => {
    const result = await build({
      entryPoints: [browserEntry()],
      bundle: true,
      platform: 'browser',
      format: 'esm',
      write: false,
      metafile: true,
      logLevel: 'silent',
    });
    // Normalise every key to forward slashes so the checks hold on Windows.
    inputs = {};
    for (const [key, value] of Object.entries(result.metafile.inputs)) {
      inputs[slash(key)] = { imports: value.imports.map((i) => ({ path: slash(i.path) })) };
    }
    keys = Object.keys(inputs);
  });

  const find = (suffix: string): string | undefined =>
    keys.find((k) => k === suffix || k.endsWith(`/${suffix}`));

  it('contains the rating modules', () => {
    for (const m of RATING_MODULES) expect(find(m), m).toBeDefined();
  });

  it('contains src/random.ts, imported only by src/rating/compute.ts', () => {
    const random = find('src/random.ts');
    expect(random).toBeDefined();
    const importers = keys.filter((k) => inputs[k]!.imports.some((i) => i.path === random));
    expect(importers.map((k) => k.slice(k.indexOf('src/')))).toEqual(['src/rating/compute.ts']);
  });

  it('contains none of the sealed-round or seat modules', () => {
    for (const m of ABSENT_MODULES) expect(find(`src/${m}`), m).toBeUndefined();
    for (const m of ABSENT_MODULES) {
      expect(keys.filter((k) => k.endsWith(`/${m}`)), m).toEqual([]);
    }
  });
});
