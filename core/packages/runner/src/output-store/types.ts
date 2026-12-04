/** Mirrors StoredOutputRef and OutputStore in core/services/api/src/outputs.ts (not imported). */
export interface StoredOutputRef {
  readonly runId: string;
  readonly key: string;
  readonly hash: string;
}

export interface OutputStore {
  /** Stores the exact text under a key derived from its hash. `hash` must equal sha256Hex(text). */
  write(text: string, hash: string): Promise<{ key: string }>;
  /** Reads the text back and refuses bytes that do not hash to `ref.hash`. */
  read(ref: StoredOutputRef): Promise<string>;
}
