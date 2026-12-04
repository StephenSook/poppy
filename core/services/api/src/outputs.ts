import { readFile } from 'node:fs/promises';
import { isAbsolute, join, normalize, sep } from 'node:path';
import { sha256Hex } from './deps.ts';

/** The stored output of one run, as the runs table names it. */
export interface StoredOutputRef {
  readonly runId: string;
  readonly key: string;
  readonly hash: string;
}

/**
 * Reads stored model outputs. A read checks the bytes against runs.output_hash and refuses a
 * mismatch, so an edited output is never shown.
 */
export interface OutputStore {
  read(ref: StoredOutputRef): Promise<string>;
}

export class OutputIntegrityError extends Error {
  constructor(runId: string) {
    super(`stored output of run ${runId} does not match its hash`);
    this.name = 'OutputIntegrityError';
  }
}

export class OutputMissingError extends Error {
  constructor(runId: string) {
    super(`stored output of run ${runId} is not available`);
    this.name = 'OutputMissingError';
  }
}

function checked(ref: StoredOutputRef, text: string): string {
  if (sha256Hex(text) !== ref.hash) {
    throw new OutputIntegrityError(ref.runId);
  }
  return text;
}

/**
 * Reads outputs from a directory on disk, outside the repository, by their storage key.
 * The S3 store for the deployed API is PLANNED (infra spec).
 */
export class DirectoryOutputStore implements OutputStore {
  readonly #root: string;

  constructor(root: string) {
    if (!isAbsolute(root)) {
      throw new Error('The output directory must be an absolute path.');
    }
    this.#root = normalize(root);
  }

  async read(ref: StoredOutputRef): Promise<string> {
    const path = normalize(join(this.#root, ref.key));
    if (!path.startsWith(this.#root + sep)) {
      throw new OutputMissingError(ref.runId);
    }
    let text: string;
    try {
      text = await readFile(path, 'utf8');
    } catch {
      throw new OutputMissingError(ref.runId);
    }
    return checked(ref, text);
  }
}

/** Holds outputs in memory, keyed by storage key. Used by tests. */
export class MemoryOutputStore implements OutputStore {
  readonly #items = new Map<string, string>();

  put(key: string, text: string): void {
    this.#items.set(key, text);
  }

  read(ref: StoredOutputRef): Promise<string> {
    const text = this.#items.get(ref.key);
    if (text === undefined) {
      return Promise.reject(new OutputMissingError(ref.runId));
    }
    return Promise.resolve(checked(ref, text));
  }
}

/** Refuses every read. Used when no output source is configured. */
export class NoOutputStore implements OutputStore {
  read(ref: StoredOutputRef): Promise<string> {
    return Promise.reject(new OutputMissingError(ref.runId));
  }
}
