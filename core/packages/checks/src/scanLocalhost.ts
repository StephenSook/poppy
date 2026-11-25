export interface LocalhostHit {
  readonly file: string;
  readonly line: number;
  readonly value: string;
}

// `localhost` in any casing, and the literal loopback address.
const PATTERN = /localhost|127\.0\.0\.1/gi;

/** Start offsets in `line` of every `localhost` that sits inside an exact allowed snippet. */
function allowedOffsets(line: string, snippets: readonly string[]): Set<number> {
  const offsets = new Set<number>();
  for (const snippet of snippets) {
    const inner = snippet.indexOf('localhost');
    if (inner === -1) continue;
    for (let at = line.indexOf(snippet); at !== -1; at = line.indexOf(snippet, at + 1)) {
      offsets.add(at + inner);
    }
  }
  return offsets;
}

/**
 * Finds every occurrence of `localhost` (any casing) and `127.0.0.1` in the text.
 * Occurrences inside longer words count. Lines are 1-based. `value` is the matched text.
 *
 * `allowedSnippets` lists exact pieces of code. A lower-case `localhost` is skipped only when it
 * is the `localhost` inside a full, exact copy of one of those snippets. The bare word, any other
 * casing, `127.0.0.1` and any changed surrounding are always reported. With no snippets, every
 * occurrence is reported.
 */
export function scanForLocalhost(
  path: string,
  text: string,
  allowedSnippets: readonly string[] = [],
): LocalhostHit[] {
  const hits: LocalhostHit[] = [];
  text.split(/\r\n|\r|\n/).forEach((content, index) => {
    const allowed = allowedOffsets(content, allowedSnippets);
    for (const match of content.matchAll(PATTERN)) {
      if (match[0] === 'localhost' && allowed.has(match.index)) continue;
      hits.push({ file: path, line: index + 1, value: match[0] });
    }
  });
  return hits;
}
