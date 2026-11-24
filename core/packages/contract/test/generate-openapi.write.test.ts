import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { OPENAPI_FILE_URL, uniqueTempPath, writeFileAtomic } from '../scripts/generate-openapi.js';

const packageDir = fileURLToPath(new URL('..', import.meta.url));
const target = fileURLToPath(OPENAPI_FILE_URL);

function runGenerator(): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['--import', './scripts/register-ts.mjs', '--experimental-strip-types', 'scripts/generate-openapi.ts'],
      { cwd: packageDir, stdio: ['ignore', 'ignore', 'pipe'] },
    );
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stderr }));
  });
}

const leftovers = (dir: string, name: string): string[] =>
  readdirSync(dir).filter((f) => f.startsWith(`${name}.`) && f.endsWith('.tmp'));

describe('generate-openapi write', () => {
  it('two generator runs started at the same time both exit 0 and leave the same bytes and no temp file', async () => {
    const before = readFileSync(target);
    const results = await Promise.all([runGenerator(), runGenerator(), runGenerator()]);
    for (const r of results) expect(r, r.stderr).toMatchObject({ code: 0 });
    const after = readFileSync(target);
    expect(after.equals(before)).toBe(true);
    expect(leftovers(dirname(target), basename(target))).toEqual([]);
    // The old shared name is gone too.
    expect(readdirSync(dirname(target))).not.toContain(`${basename(target)}.tmp`);
  }, 120_000);

  it('the temp name differs between two calls and sits in the target directory', () => {
    const a = uniqueTempPath(target);
    const b = uniqueTempPath(target);
    expect(a).not.toBe(b);
    expect(dirname(a)).toBe(dirname(target));
    expect(basename(a)).toContain(String(process.pid));
    expect(basename(a).startsWith(`${basename(target)}.`)).toBe(true);
    expect(a.endsWith('.tmp')).toBe(true);
  });

  it('writes the exact bytes, replaces an existing file and leaves no temp file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'poppy-openapi-'));
    try {
      const file = join(dir, 'openapi.json');
      writeFileSync(file, 'old');
      writeFileAtomic(file, '{"a":1}\n');
      expect(readFileSync(file, 'utf8')).toBe('{"a":1}\n');
      expect(readdirSync(dir)).toEqual(['openapi.json']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('removes its temp file and keeps the target when the rename fails', () => {
    const dir = mkdtempSync(join(tmpdir(), 'poppy-openapi-'));
    try {
      // A directory at the target path makes the rename fail after the temp file is written.
      const file = join(dir, 'openapi.json');
      mkdirSync(file);
      writeFileSync(join(file, 'keep'), 'x');
      expect(() => writeFileAtomic(file, 'new')).toThrow();
      expect(readdirSync(dir)).toEqual(['openapi.json']);
      expect(readdirSync(file)).toEqual(['keep']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('removes its temp file when the write fails and does not touch another run\'s file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'poppy-openapi-'));
    try {
      const file = join(dir, 'openapi.json');
      writeFileSync(file, 'old');
      // A non-string payload fails inside the write, after the exclusive create.
      expect(() => writeFileAtomic(file, undefined as unknown as string)).toThrow();
      expect(readFileSync(file, 'utf8')).toBe('old');
      expect(readdirSync(dir)).toEqual(['openapi.json']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
