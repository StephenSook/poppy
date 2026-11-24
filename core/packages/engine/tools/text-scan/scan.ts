import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type FindingKind = 'app-name' | 'sealed-text' | 'product-name-case' | 'undecodable-file';

/** Fixed reasons a non-binary file cannot be read as text. Never a decoder message. */
export type UndecodableReason = 'invalid-utf8' | 'invalid-utf16' | 'nul-byte';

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
  /** Decoded text. Empty when `undecodable` is set. */
  readonly text: string;
  /** Set when the file is not a known binary format and cannot be decoded. The scan reports it as a finding. */
  readonly undecodable?: UndecodableReason;
}

export type DecodeResult =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'binary' }
  | { readonly kind: 'undecodable'; readonly reason: UndecodableReason };

const PRODUCT_NAME = 'poppy';
/** Generated output and dependencies only. Nothing hand-written is skipped. */
const SKIPPED_DIRS = new Set(['node_modules', '.turbo', 'dist', 'build', 'out', 'coverage', '.vite', 'cdk.out']);
const SKIPPED_FILE_SUFFIXES = ['.tsbuildinfo'];
/** Sealed text shorter than this (after trimming) is ignored, so a stray short input cannot match everywhere. */
export const MIN_SEALED_LENGTH = 8;
/** A walk that finds fewer files than this is treated as a wrong root, not a clean tree. */
export const MIN_FILE_COUNT = 10;

/** Lower-case extensions (no dot) of known binary formats. These files are never read as text. */
export const BINARY_EXTENSIONS: readonly string[] = [
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'pgm', 'ppm', 'bmp', 'pdf',
  'woff', 'woff2', 'ttf', 'otf', 'zip', 'gz', 'wasm', 'mp4', 'mp3', 'wav',
];

/**
 * Classifies a file. Only a known binary extension is skipped ('binary').
 * Anything else must decode: UTF-16 BOM (LE then BE), else strict UTF-8 with no NUL.
 * A file that does not decode is 'undecodable' with a fixed reason, so the scan fails instead of skipping it.
 * A NUL byte in a non-binary file without a UTF-16 BOM is 'nul-byte'.
 * A leading BOM is never part of the returned text.
 */
export function decodeTextFile(path: string, bytes: Uint8Array): DecodeResult {
  const dot = path.lastIndexOf('.');
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  if (dot > slash && BINARY_EXTENSIONS.includes(path.slice(dot + 1).toLowerCase())) return { kind: 'binary' };

  const utf16 = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be'
    : null;
  if (utf16 !== null) {
    try {
      return { kind: 'text', text: new TextDecoder(utf16, { fatal: true }).decode(bytes.subarray(2)) };
    } catch {
      return { kind: 'undecodable', reason: 'invalid-utf16' };
    }
  }
  if (bytes.includes(0)) return { kind: 'undecodable', reason: 'nul-byte' };
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return { kind: 'text', text: text.charCodeAt(0) === 0xfeff ? text.slice(1) : text };
  } catch {
    return { kind: 'undecodable', reason: 'invalid-utf8' };
  }
}

/** Thrown when the sealed file parses but is not a JSON array. The message is fixed and holds no file content. */
export class SealedFormatError extends Error {
  constructor() {
    super('sealed tasks file must be a JSON array');
    this.name = 'SealedFormatError';
  }
}

export type UnusableReason = 'not-a-string' | 'empty' | 'too-short' | 'control-character';

/**
 * Control characters that make an entry unusable: U+0000 to U+001F except tab, LF and CR, plus U+007F.
 * C1 (U+0080 to U+009F) is not included: the brief defines the set without it, and C1 code points
 * can occur in ordinary decoded text, so they are left alone.
 */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTER = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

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
    if (CONTROL_CHARACTER.test(entry)) unusable.push({ index, reason: 'control-character', length });
    else if (length === 0) unusable.push({ index, reason: 'empty', length });
    else if (length < MIN_SEALED_LENGTH) unusable.push({ index, reason: 'too-short', length });
    else usable.push(entry);
  });
  return { usable, unusable };
}

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function scanText(file: ScanFile, input: ScanInput): Finding[] {
  if (file.undecodable !== undefined) {
    return [{ kind: 'undecodable-file', file: file.path, detail: `cannot decode: ${file.undecodable}` }];
  }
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
        const decoded = decodeTextFile(full, readFileSync(full));
        if (decoded.kind === 'text') out.push({ path: full, text: decoded.text });
        else if (decoded.kind === 'undecodable') out.push({ path: full, text: '', undecodable: decoded.reason });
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
    throw new SealedFormatError();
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
