export interface BannedWordHit {
  readonly file: string;
  readonly line: number;
  readonly word: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Finds every whole-word, case-insensitive occurrence of each word in the text.
 * A match must not touch a letter, digit, underscore or hyphen on either side.
 * Hits come back in line order, then column order. Lines are 1-based.
 */
export function scanBannedWords(
  path: string,
  text: string,
  words: readonly string[],
): BannedWordHit[] {
  const hits: { line: number; column: number; word: string }[] = [];
  const lines = text.split(/\r\n|\r|\n/);
  for (const word of words) {
    if (word.length === 0) continue;
    const pattern = new RegExp(`(?<![\\w-])${escapeRegExp(word)}(?![\\w-])`, 'gi');
    lines.forEach((content, index) => {
      for (const match of content.matchAll(pattern)) {
        hits.push({ line: index + 1, column: match.index, word });
      }
    });
  }
  hits.sort((a, b) => a.line - b.line || a.column - b.column);
  return hits.map((hit) => ({ file: path, line: hit.line, word: hit.word }));
}
