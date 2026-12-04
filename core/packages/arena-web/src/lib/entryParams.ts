export interface EntryParams {
  readonly code: string | null;
  readonly round: string | null;
}

/**
 * Reads `code` and `round` from a raw query string with URLSearchParams, never from the
 * router's parsed (JSON-coerced) search. The first value wins on a duplicate key. An absent
 * key is null, never the empty string.
 */
export function readEntryParams(searchStr: string): EntryParams {
  const params = new URLSearchParams(searchStr);
  return { code: params.get('code'), round: params.get('round') };
}
