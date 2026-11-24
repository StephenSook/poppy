import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkSealedEntries,
  collectFiles,
  decodeTextFile,
  loadAppWords,
  MIN_FILE_COUNT,
  scanFiles,
  scanText,
  type ScanInput,
} from './scan.js';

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

describe('walk covers every text file', () => {
  const temps: string[] = [];
  afterEach(() => {
    for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('scans .txt and no-extension files and reports a file holding a NUL byte as undecodable', () => {
    const dir = mkdtempSync(join(tmpdir(), 'text-scan-'));
    temps.push(dir);
    const mixed = `${product.charAt(0).toUpperCase()}${product.slice(1)}`;
    mkdirSync(join(dir, 'fixtures'));
    mkdirSync(join(dir, 'node_modules'));
    writeFileSync(join(dir, 'fixtures', 'task.txt'), `plain note about ${first}\n`);
    writeFileSync(join(dir, 'NOTES'), `the ${mixed} engine\n`);
    writeFileSync(join(dir, 'blob.bin'), Buffer.concat([Buffer.from([0]), Buffer.from(` ${first} `)]));
    writeFileSync(join(dir, 'node_modules', 'dep.txt'), `${first}\n`);

    const files = collectFiles(dir);
    const names = files.map((file) => file.path.slice(dir.length + 1).replaceAll('\\', '/')).sort();
    expect(names).toEqual(['NOTES', 'blob.bin', 'fixtures/task.txt']);

    const findings = scanFiles(files, input);
    expect(findings.some((f) => f.kind === 'app-name' && f.file.endsWith('task.txt'))).toBe(true);
    expect(findings.some((f) => f.kind === 'product-name-case' && f.file.endsWith('NOTES'))).toBe(true);
    const blob = findings.filter((f) => f.file.endsWith('blob.bin'));
    expect(blob).toEqual([{ kind: 'undecodable-file', file: join(dir, 'blob.bin'), detail: 'cannot decode: nul-byte' }]);
  });

  it('fails the scan on a Windows-1252 file and never leaks the text after the bad byte', () => {
    const dir = mkdtempSync(join(tmpdir(), 'text-scan-legacy-'));
    temps.push(dir);
    const phrase = ['legacy', randomUUID(), 'phrase', 'after', 'bad', 'byte'].join(' ');
    writeFileSync(
      join(dir, 'legacy.txt'),
      Buffer.concat([Buffer.from('plain ascii line\n'), Buffer.from([0xe9]), Buffer.from(`\n${phrase}\n`)]),
    );

    const files = collectFiles(dir);
    const findings = scanFiles(files, { appWords, sealedTexts: [phrase] });
    const undecodable = findings.filter((f) => f.kind === 'undecodable-file');
    expect(undecodable).toHaveLength(1);
    expect(undecodable[0]?.file).toBe(join(dir, 'legacy.txt'));
    expect(undecodable[0]?.detail).toBe('cannot decode: invalid-utf8');
    expect(findings.some((f) => f.kind === 'sealed-text')).toBe(false);
    expect(JSON.stringify(findings)).not.toContain(phrase);
  });
});

describe('sealed entry check', () => {
  const longEntry = ['an', 'unused', 'sealed', 'task'].join(' ');
  const shortEntry = ['2', '+', '2?'].join(' ');

  it('reports a too-short entry by index and does not pass the list', () => {
    const result = checkSealedEntries([longEntry, shortEntry]);
    expect(result.unusable).toEqual([{ index: 1, reason: 'too-short', length: shortEntry.length }]);
    expect(result.usable).toEqual([longEntry]);
    expect(result.unusable.length === 0).toBe(false);
  });

  it('reports non-string and empty entries', () => {
    const result = checkSealedEntries([longEntry, 42, '   ', '']);
    expect(result.unusable.map((u) => [u.index, u.reason])).toEqual([
      [1, 'not-a-string'],
      [2, 'empty'],
      [3, 'empty'],
    ]);
  });

  it('gives no unusable entries when all are long enough', () => {
    const result = checkSealedEntries([longEntry, `${longEntry} again`]);
    expect(result.unusable).toEqual([]);
    expect(result.usable).toHaveLength(2);
  });

  describe('scan:sealed CLI', () => {
    const temps: string[] = [];
    afterEach(() => {
      for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
    });

    it('exits non-zero, names the index and length, and never echoes the entry', () => {
      const dir = mkdtempSync(join(tmpdir(), 'sealed-cli-'));
      temps.push(dir);
      const file = join(dir, 'list.json');
      writeFileSync(file, JSON.stringify([longEntry, shortEntry]));
      const cli = join(engineRoot, 'tools', 'text-scan', 'sealed-cli.ts');
      const result = spawnSync(process.execPath, [cli], {
        env: { ...process.env, SEALED_TASKS_FILE: file },
        encoding: 'utf8',
      });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('index 1');
      expect(result.stderr).toContain(`length ${shortEntry.length}`);
      expect(result.stderr).not.toContain(shortEntry);
      expect(result.stderr).not.toContain(longEntry);
    });
  });
});

describe('app word matching ignores case', () => {
  it('reports an app-name finding for an upper-cased listed word', () => {
    const upper = first.toUpperCase();
    expect(upper).not.toBe(first);
    const findings = scanText({ path: 'fixture.ts', text: `// notes about ${upper} here\n` }, input);
    expect(findings.some((f) => f.kind === 'app-name')).toBe(true);
  });
});

describe('scan:sealed CLI cases', () => {
  const cliPath = join(engineRoot, 'tools', 'text-scan', 'sealed-cli.ts');
  const TIMEOUT = 60_000;
  const temps: string[] = [];
  afterEach(() => {
    for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'sealed-cli-case-'));
    temps.push(dir);
    return dir;
  }

  /** Runs the CLI with a copy of the parent env. `sealedFile` undefined means the variable is deleted. */
  function runCli(sealedFile: string | undefined) {
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.SEALED_TASKS_FILE;
    if (sealedFile !== undefined) env.SEALED_TASKS_FILE = sealedFile;
    return spawnSync(process.execPath, [cliPath], { env, encoding: 'utf8', timeout: 50_000 });
  }

  function uniqueText(label: string): string {
    return [label, randomUUID(), 'filler', 'words', 'for', 'length'].join(' ');
  }

  it('exits non-zero with the unset-or-empty message when SEALED_TASKS_FILE is unset', () => {
    const result = runCli(undefined);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('SEALED_TASKS_FILE is unset or empty');
  }, TIMEOUT);

  it('exits non-zero when SEALED_TASKS_FILE points to a missing file', () => {
    const missing = join(tempDir(), 'does-not-exist.json');
    const result = runCli(missing);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('cannot use SEALED_TASKS_FILE');
    expect(result.stderr).toContain('ENOENT');
  }, TIMEOUT);

  it('exits non-zero for a too-short entry, names index and too-short, and never echoes text', () => {
    const file = join(tempDir(), 'list.json');
    const good = uniqueText('good');
    const short = 'ab cd';
    writeFileSync(file, JSON.stringify([good, short]));
    const result = runCli(file);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('index 1');
    expect(result.stderr).toContain('too-short');
    expect(result.stderr).not.toContain(good);
    expect(result.stderr).not.toContain(short);
  }, TIMEOUT);

  it('exits non-zero with a fixed message for malformed JSON and never echoes the file content', () => {
    const token = `tok-${randomUUID()}`;
    const file = join(tempDir(), 'bad.json');
    writeFileSync(file, `["${token} `);
    const result = runCli(file);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('SEALED_TASKS_FILE is not valid JSON.');
    expect(result.stderr).not.toContain(token);
    expect(result.stdout).not.toContain(token);
  }, TIMEOUT);

  it('exits non-zero for valid JSON that is not an array and never echoes it', () => {
    const token = `tok-${randomUUID()}`;
    const file = join(tempDir(), 'string.json');
    writeFileSync(file, JSON.stringify(token));
    const result = runCli(file);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('not a JSON array');
    expect(result.stderr).not.toContain(token);
    expect(result.stdout).not.toContain(token);
  }, TIMEOUT);

  it('prints only the error code when the path is a directory', () => {
    const result = runCli(tempDir());
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('error code EISDIR');
  }, TIMEOUT);

  it('exits non-zero for a control-character entry, names index and reason, and never echoes text', () => {
    const token = `tok-${randomUUID()}`;
    const bad = [token, 'filler', String.fromCharCode(0), 'words', 'for', 'length'].join(' ');
    const file = join(tempDir(), 'ctl.json');
    writeFileSync(file, JSON.stringify([uniqueText('good'), bad]));
    const result = runCli(file);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('index 1');
    expect(result.stderr).toContain('control-character');
    expect(result.stderr).not.toContain(token);
    expect(result.stderr).not.toContain(String.fromCharCode(0));
  }, TIMEOUT);

  it('exits 0 for valid entries absent from core/ and reports the counts', () => {
    const file = join(tempDir(), 'list.json');
    const entries = [uniqueText('alpha'), uniqueText('beta')];
    writeFileSync(file, JSON.stringify(entries));
    const result = runCli(file);
    expect(result.status, result.stderr).toBe(0);
    const match = /checked (\d+) sealed text\(s\) against (\d+) files/.exec(result.stdout);
    expect(match).not.toBeNull();
    expect(Number(match?.[1])).toBe(entries.length);
    expect(Number(match?.[2])).toBeGreaterThanOrEqual(MIN_FILE_COUNT);
  }, TIMEOUT);
});

describe('sealed entry control characters', () => {
  const pad = ['an', 'unused', 'sealed', 'task', 'text'];
  const withChar = (code: number): string => [...pad, String.fromCharCode(code), ...pad].join(' ');

  it('marks an entry holding NUL unusable with reason control-character', () => {
    const entry = withChar(0);
    const result = checkSealedEntries([entry]);
    expect(result.usable).toEqual([]);
    expect(result.unusable).toEqual([{ index: 0, reason: 'control-character', length: entry.length }]);
  });

  it('marks entries holding U+0001 and U+007F unusable', () => {
    const result = checkSealedEntries([withChar(1), withChar(0x7f)]);
    expect(result.unusable.map((u) => [u.index, u.reason])).toEqual([
      [0, 'control-character'],
      [1, 'control-character'],
    ]);
  });

  it('keeps entries with tab, newline or carriage return usable', () => {
    const entries = [withChar(9), withChar(10), withChar(13)];
    const result = checkSealedEntries(entries);
    expect(result.unusable).toEqual([]);
    expect(result.usable).toHaveLength(3);
  });
});

describe('text detection', () => {
  const temps: string[] = [];
  afterEach(() => {
    for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  const tempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'text-scan-decode-'));
    temps.push(dir);
    return dir;
  };
  const phrase = `notes about ${first} here`;

  it('decodes a UTF-16LE file with a BOM and flags it', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'le.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(phrase, 'utf16le')]));
    const files = collectFiles(dir);
    expect(files.map((f) => f.text)).toEqual([phrase]);
    expect(scanFiles(files, input).some((f) => f.kind === 'app-name')).toBe(true);
  });

  it('decodes a UTF-16BE file with a BOM and flags it', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'be.txt'), Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(phrase, 'utf16le').swap16()]));
    const files = collectFiles(dir);
    expect(files.map((f) => f.text)).toEqual([phrase]);
    expect(scanFiles(files, input).some((f) => f.kind === 'app-name')).toBe(true);
  });

  it('skips a NUL-free file with a known binary extension', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'image.png'), Buffer.from(phrase));
    expect(decodeTextFile('image.PNG', Buffer.from(phrase))).toEqual({ kind: 'binary' });
    expect(collectFiles(dir)).toEqual([]);
  });

  it('reports invalid UTF-8 in a non-binary file as undecodable', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'bad.txt'), Buffer.from([0xc3, 0x28]));
    expect(decodeTextFile('bad.txt', Buffer.from([0xc3, 0x28]))).toEqual({ kind: 'undecodable', reason: 'invalid-utf8' });
    expect(collectFiles(dir)).toEqual([{ path: join(dir, 'bad.txt'), text: '', undecodable: 'invalid-utf8' }]);
  });

  it('reports a NUL byte in a non-binary file as undecodable', () => {
    expect(decodeTextFile('x.txt', Buffer.from([0x41, 0, 0x42]))).toEqual({ kind: 'undecodable', reason: 'nul-byte' });
  });

  it('reports a UTF-16 file with an odd byte count as undecodable', () => {
    expect(decodeTextFile('odd.txt', Buffer.from([0xff, 0xfe, 0x41]))).toEqual({ kind: 'undecodable', reason: 'invalid-utf16' });
  });

  it('decodes a UTF-8 file with a BOM without the BOM', () => {
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(phrase)]);
    expect(decodeTextFile('bom.txt', bytes)).toEqual({ kind: 'text', text: phrase });
  });
});
