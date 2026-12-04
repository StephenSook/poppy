export interface ByteDiff {
  /** Zero-based index of the first position where the two arrays differ. */
  readonly position: number;
  /** Byte of `a` at `position`, or null when `a` ends before it. */
  readonly a: number | null;
  /** Byte of `b` at `position`, or null when `b` ends before it. */
  readonly b: number | null;
}

/** The first differing position of two byte arrays, or null when they are equal. */
export function firstDifference(a: Uint8Array, b: Uint8Array): ByteDiff | null {
  const shared = Math.min(a.length, b.length);
  for (let i = 0; i < shared; i += 1) {
    if (a[i] !== b[i]) return { position: i, a: a[i] ?? null, b: b[i] ?? null };
  }
  if (a.length === b.length) return null;
  return { position: shared, a: a[shared] ?? null, b: b[shared] ?? null };
}
