const EMPTY_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=$/;

/**
 * Returns the 1-based line number of the first line that is not blank, a comment,
 * or `NAME=` with an empty value. Returns null when every line is acceptable.
 */
export function checkEnvExample(text: string): number | null {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = (lines[i] ?? '').trim();
    if (line === '' || line.startsWith('#')) continue;
    if (!EMPTY_ASSIGNMENT.test(line)) return i + 1;
  }
  return null;
}
