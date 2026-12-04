/** docs/practice.md labels unbuilt work as PLANNED and stays free of ARNs and long dashes. No DB. */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const docPath = resolve(here, '../../../../docs/practice.md');
const doc = readFileSync(docPath, 'utf8');

/** The text under the heading that carries the PLANNED label, up to the next heading. */
function plannedSection(text: string): string {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^#{1,6}\s.*\bPLANNED\b/.test(l));
  if (start === -1) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^#{1,6}\s/.test(l));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n');
}

describe('docs/practice.md', () => {
  const planned = plannedSection(doc);
  const items: Array<[string, RegExp]> = [
    ['the practice screens', /practice screens/i],
    ['the judge door screen', /judge door screen/i],
    ['the reveal page', /reveal page/i],
    ['the guest session route X1', /guest session route X1/i],
    ['the Orval client', /Orval client/i],
  ];

  it('has a heading labelled PLANNED', () => {
    expect(planned.length).toBeGreaterThan(0);
  });

  it.each(items)('labels %s as PLANNED', (_name, pattern) => {
    expect(planned).toMatch(pattern);
  });

  it('contains no AWS ARN', () => {
    expect(doc).not.toContain('arn:aws');
  });

  it('contains no em dash or en dash', () => {
    expect(doc).not.toMatch(/[\u2014\u2013]/);
  });
});
