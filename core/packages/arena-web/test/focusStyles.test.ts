import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HEADING_FOCUS_CLASS } from '../src/lib/focusClass.ts';

const webSrc = resolve(import.meta.dirname, '..', 'src');
const uiSrc = resolve(import.meta.dirname, '..', '..', 'ui', 'src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(tsx?|css)$/.test(name) ? [path] : [];
  });
}

// A bare focus: utility paints on mouse focus. focus-visible: and focus-within: are allowed.
const BARE_FOCUS = /(?<![\w-])focus:(?:outline|ring)/;

describe('focus styles are mouse-safe', () => {
  const files = [...sourceFiles(webSrc), ...sourceFiles(uiSrc)];

  it('scans a non-empty set of files', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it.each(files)('%s has no bare focus:outline or focus:ring utility', (file) => {
    expect(readFileSync(file, 'utf8')).not.toMatch(BARE_FOCUS);
  });

  it('flags a bare utility and allows the focus-visible and focus-within forms', () => {
    expect('focus:outline-2').toMatch(BARE_FOCUS);
    expect('focus:ring-2').toMatch(BARE_FOCUS);
    expect('focus-visible:outline-2 focus-within:ring-2').not.toMatch(BARE_FOCUS);
  });

  it('the shared heading focus class drops the default outline and paints a focus-visible poppy ring', () => {
    const classes = HEADING_FOCUS_CLASS.split(' ');
    expect(classes).toContain('outline-none');
    expect(classes).toContain('focus-visible:outline-2');
    expect(classes).toContain('focus-visible:outline-offset-2');
    expect(classes).toContain('focus-visible:outline-poppy');
  });

  it.each(['HomeScreen', 'JoinScreen', 'VoteScreen', 'VerdictScreen', 'SeatDoneScreen'])(
    '%s heading uses the shared heading focus class',
    (name) => {
      const text = readFileSync(join(webSrc, 'screens', `${name}.tsx`), 'utf8');
      const heading = /<h1 ref=\{headingRef\}[^>]*>/.exec(text)?.[0] ?? '';
      expect(heading).toContain('tabIndex={-1}');
      expect(heading).toContain('${HEADING_FOCUS_CLASS}');
      expect(text).toContain("from '../lib/focusClass.ts'");
    },
  );
});
