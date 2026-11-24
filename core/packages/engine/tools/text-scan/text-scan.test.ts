import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { collectFiles, loadAppWords, MIN_FILE_COUNT, scanFiles, scanText, type ScanInput } from './scan.js';

const engineRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const coreRoot = resolve(engineRoot, '..', '..');
const repoRoot = resolve(coreRoot, '..');
const appWords = loadAppWords(join(repoRoot, 'docs', 'text-scan', 'app-words.json'));
const input: ScanInput = { appWords, sealedTexts: [] };

// Failing fixtures are built at test time so no banned text is written in this tree.
const first = appWords[0];
if (first === undefined) throw new Error('app word list is empty');
const SYNTHETIC_SEALED = ['synthetic', 'sealed', 'task', 'text', 'for', 'the', 'scan', 'test'].join(' ');
const product = 'poppy';

const FIXTURES = {
  'app-name': { text: `// notes about ${first} here\nexport const a = 1;\n`, input: { appWords, sealedTexts: [] } },
  'sealed-text': {
    text: `export const t = '${SYNTHETIC_SEALED}';\n`,
    input: { appWords, sealedTexts: [SYNTHETIC_SEALED] },
  },
  'product-name-case (upper)': { text: `// ${product.toUpperCase()} engine\n`, input: { appWords, sealedTexts: [] } },
  'product-name-case (mixed)': {
    text: `// ${product.charAt(0).toUpperCase()}${product.slice(1)} engine\n`,
    input: { appWords, sealedTexts: [] },
  },
} as const;

const EXPECTED_KIND = {
  'app-name': 'app-name',
  'sealed-text': 'sealed-text',
  'product-name-case (upper)': 'product-name-case',
  'product-name-case (mixed)': 'product-name-case',
} as const;

describe('static text scan', () => {
  for (const [name, fixture] of Object.entries(FIXTURES) as [keyof typeof FIXTURES, (typeof FIXTURES)[keyof typeof FIXTURES]][]) {
    it(`fires on the failing fixture: ${name}`, () => {
      const findings = scanText({ path: 'fixture.ts', text: fixture.text }, fixture.input);
      expect(findings.length).toBeGreaterThan(0);
      expect(findings.every((f) => f.kind === EXPECTED_KIND[name])).toBe(true);
    });
  }

  it('does not flag lowercase product name or clean text', () => {
    expect(scanText({ path: 'ok.ts', text: `// ${product} engine, @${product}/engine\n` }, input)).toEqual([]);
  });

  it('ignores very short sealed inputs', () => {
    expect(scanText({ path: 'ok.ts', text: 'abc def' }, { appWords: [], sealedTexts: ['abc'] })).toEqual([]);
  });

  it('has a non-empty app word list outside core', () => {
    expect(appWords.length).toBeGreaterThan(0);
  });

  it('finds no app names or product-name case anywhere in core/', () => {
    const files = collectFiles(coreRoot);
    const walked = new Set(files.map((file) => resolve(file.path).toLowerCase()));
    expect(files.length).toBeGreaterThanOrEqual(MIN_FILE_COUNT);
    expect(walked.has(resolve(engineRoot, 'src', 'index.ts').toLowerCase())).toBe(true);
    expect(scanFiles(files, { appWords, sealedTexts: [] })).toEqual([]);
  });
});
