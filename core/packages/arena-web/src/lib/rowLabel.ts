/** The index label of a list row: 1-based from list position, zero-padded to at least two digits. */
export function rowLabel(index: number): string {
  return String(index + 1).padStart(2, '0');
}
