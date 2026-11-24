import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type FindingKind = 'app-name' | 'sealed-text' | 'product-name-case';

export interface Finding {
  readonly kind: FindingKind;
  readonly file: string;
  readonly detail: string;
}

export interface ScanInput {
  /** Words or phrases that name an app. Loaded from outside core/. */
  readonly appWords: readonly string[];
  /** Sealed task text supplied at run time. Never stored in the repo. */
  readonly sealedTexts: readonly string[];
}

export interface ScanFile {
  readonly path: string;
  readonly text: string;
}

const PRODUCT_NAME = 'poppy';
/** Generated output and dependencies only. Nothing hand-written is skipped. */
const SKIPPED_DIRS = new Set(['node_modules', '.turbo', 'dist', 'build', 'out', 'coverage', '.vite', 'cdk.out']);
const SKIPPED_FILE_SUFFIXES = ['.tsbuildinfo'];
/** Sealed text shorter than this (after trimming) is ignored, so a stray short input cannot match everywhere. */
export const MIN_SEALED_LENGTH = 8;
/** A walk that finds fewer files than this is treated as a wrong root, not a clean tree. */
export const MIN_FILE_COUNT = 10;

export type UnusableReason = 'not-a-string' | 'empty' | 'too-short';

export interface UnusableEntry {
  readonly index: number;
  readonly reason: UnusableReason;
  /** Length after normalisation (0 for a non-string). Never the text itself. */
  readonly length: number;
}

export interface SealedEntryCheck {
  readonly usable: string[];
  readonly unusable: UnusableEntry[];
}

/**
 * Splits sealed entries into those the scan can compare and those it cannot.
 * Nothing is dropped silently: every unusable entry is reported by index, reason and length.
 * The entry text is never returned in `unusable`.
 */
export function checkSealedEntries(entries: readonly unknown[]): SealedEntryCheck {
  const usable: string[] = [];
  const unusable: UnusableEntry[] = [];
  entries.forEach((entry, index) => {
    if (typeof entry !== 'string') {
      unusable.push({ index, reason: 'not-a-string', length: 0 });
      return;
    }
    const length = normalize(entry).length;
    if (length === 0) unusable.push({ index, reason: 'empty', length });
    else if (length < MIN_SEALED_LENGTH) unusable.push({ index, reason: 'too-short', length });
    else usable.push(entry);
  });
  return { usable, unusable };
}

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function scanText(file: ScanFile, input: ScanInput): Finding[] {
  const findings: Finding[] = [];
  const haystack = normalize(file.text);

  for (const word of input.appWords) {
    const needle = normalize(word);
    if (needle.length > 0 && haystack.includes(needle)) {
      findings.push({ kind: 'app-name', file: file.path, detail: `app-name word list entry #${input.appWords.indexOf(word)}` });
    }
  }

  for (const [index, sealed] of input.sealedTexts.entries()) {
    const needle = normalize(sealed);
    if (needle.length >= MIN_SEALED_LENGTH && haystack.includes(needle)) {
      findings.push({ kind: 'sealed-text', file: file.path, detail: `sealed input #${index}` });
    }
  }

  for (const match of file.text.matchAll(new RegExp(PRODUCT_NAME, 'gi'))) {
    if (match[0] !== PRODUCT_NAME) {
      findings.push({ kind: 'product-name-case', file: file.path, detail: `at offset ${match.index}` });
    }
  }

  return findings;
}

export function collectFiles(root: string): ScanFile[] {
  const out: ScanFile[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) walk(full);
      } else if (entry.isFile() && !SKIPPED_FILE_SUFFIXES.some((suffix) => entry.name.endsWith(suffix))) {
        const bytes = readFileSync(full);
        if (bytes.includes(0)) continue; // binary file
        out.push({ path: full, text: bytes.toString('utf8') });
      }
    }
  };
  walk(root);
  return out;
}

export function scanTree(root: string, input: ScanInput): Finding[] {
  return collectFiles(root).flatMap((file) => scanText(file, input));
}

/** Scans already-collected files. */
export function scanFiles(files: readonly ScanFile[], input: ScanInput): Finding[] {
  return files.flatMap((file) => scanText(file, input));
}

/**
 * Sealed text is run-time input. The caller points SEALED_TASKS_FILE at a local
 * JSON array of strings. When it is unset the list is empty and the sealed-text
 * check has nothing to compare against.
 */
export function loadSealedEntries(path: string | undefined): unknown[] {
  if (path === undefined || path === '') return [];
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(parsed)) {
    throw new Error('sealed tasks file must be a JSON array');
  }
  return parsed;
}

export function loadAppWords(path: string): string[] {
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  const words = (parsed as { words?: unknown }).words;
  if (!Array.isArray(words) || !words.every((item) => typeof item === 'string')) {
    throw new Error('app word list must hold a words array of strings');
  }
  return words;
}
