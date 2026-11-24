import { describe, expect, it } from 'vitest';
import {
  findAssertCalls,
  findSkips,
  numericConstants,
  resolveAssertRuns,
  stripComments,
  tagHomes,
  tagNumbers,
} from './scan.ts';

// Every fixture below is synthetic text built for these tests.

describe('stripComments', () => {
  it('removes line and block comments', () => {
    const out = stripComments('a // gone\n/* gone\nalso */ b');
    expect(out).not.toContain('gone');
    expect(out).toContain('a');
    expect(out).toContain('b');
  });

  it('keeps comment markers inside strings', () => {
    expect(stripComments('const u = "http://x"; // tail')).toBe('const u = "http://x"; ');
  });

  it('removes a trailing comment after code', () => {
    expect(stripComments('it.skip("x"); // note')).toBe('it.skip("x"); ');
  });
});

describe('tagNumbers and tagHomes', () => {
  it('lists distinct numbers for one feature only, ascending', () => {
    const text = 'Feature: demo, Property 3 Feature: demo, Property 3 Feature: demo, Property 12 Feature: other, Property 1';
    expect(tagNumbers(text, 'demo')).toEqual([3, 12]);
  });

  it('does not read Property 1 inside Property 10', () => {
    expect(tagNumbers('Feature: demo, Property 10', 'demo')).toEqual([10]);
  });

  it('maps each number to the files carrying it', () => {
    const homes = tagHomes(
      [
        { name: 'a', text: 'Feature: demo, Property 1' },
        { name: 'b', text: 'Feature: demo, Property 1 Feature: demo, Property 2' },
      ],
      'demo',
    );
    expect(homes.get(1)).toEqual(['a', 'b']);
    expect(homes.get(2)).toEqual(['b']);
  });
});

describe('numericConstants', () => {
  it('reads integer constants and drops a name declared with two values', () => {
    const c = numericConstants('const A = 100;\nconst B_1 = 1_000;\nconst C = 5;\nconst C = 6;\nconst D = f();');
    expect(c.get('A')).toBe(100);
    expect(c.get('B_1')).toBe(1000);
    expect(c.has('C')).toBe(false);
    expect(c.has('D')).toBe(false);
  });
});

describe('findAssertCalls', () => {
  it('takes the whole argument text with nested parentheses and strings', () => {
    const calls = findAssertCalls('fc.assert(fc.property(a, (x) => f(")")), { numRuns: 100 }); fc.assert(b)');
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain('numRuns: 100');
    expect(calls[1]).toBe('b');
  });
});

describe('resolveAssertRuns', () => {
  it('resolves a literal and a named constant', () => {
    const text = 'const N = 150;\nfc.assert(p, { numRuns: N });\nfc.assert(p, { numRuns: 100 });';
    const r = resolveAssertRuns(text);
    expect(r).toEqual([
      { ok: true, value: 150, raw: 'N' },
      { ok: true, value: 100, raw: '100' },
    ]);
  });

  it('accepts an option followed by a newline and a comma', () => {
    const r = resolveAssertRuns('const N = 100;\nfc.assert(p, {\n  numRuns: N,\n  seed: 1,\n});');
    expect(r[0]).toMatchObject({ ok: true, value: 100 });
  });

  it('refuses an expression on the same line', () => {
    const r = resolveAssertRuns('const N = 200;\nfc.assert(p, { numRuns: N - 99 });');
    expect(r[0]?.ok).toBe(false);
  });

  it('refuses an expression continued on the next line', () => {
    const r = resolveAssertRuns('const N = 200;\nfc.assert(p, { numRuns: N\n - 99 });');
    expect(r[0]?.ok).toBe(false);
  });

  it('refuses a call, a ternary and shorthand', () => {
    expect(resolveAssertRuns('fc.assert(p, { numRuns: f() });')[0]?.ok).toBe(false);
    expect(resolveAssertRuns('fc.assert(p, { numRuns: a ? 100 : 5 });')[0]?.ok).toBe(false);
    expect(resolveAssertRuns('const numRuns = 100;\nfc.assert(p, { numRuns });')[0]?.ok).toBe(false);
  });

  it('refuses an unknown name, a missing numRuns and a repeated numRuns', () => {
    expect(resolveAssertRuns('fc.assert(p, { numRuns: MISSING });')[0]?.ok).toBe(false);
    expect(resolveAssertRuns('fc.assert(p);')[0]?.ok).toBe(false);
    expect(resolveAssertRuns('fc.assert(p, { numRuns: 100, numRuns: 100 });')[0]?.ok).toBe(false);
  });

  it('reports a value below 100 as a value for the guard to compare', () => {
    expect(resolveAssertRuns('fc.assert(p, { numRuns: 99 });')[0]).toMatchObject({ ok: true, value: 99 });
  });

  it('ignores numRuns outside fc.assert, such as fc.sample', () => {
    expect(resolveAssertRuns('fc.sample(a, { numRuns: 1 });')).toEqual([]);
  });
});

describe('findSkips', () => {
  it.each([
    ['dot skip', 'it.skip("a", f);'],
    ['dot only', 'describe.only("a", f);'],
    ['dot todo', 'test.todo("a");'],
    ['skipIf', 'it.skipIf(x)("a", f);'],
    ['runIf', 'it.runIf(x)("a", f);'],
    ['fails', 'it.fails("a", f);'],
    ['chained', 'it.concurrent.skip("a", f);'],
    ['next line', 'it\n  .skip("a", f);'],
    ['next line before the dot', 'describe\n.only("a", f);'],
    ['bracket single', "it['skip']('a', f);"],
    ['bracket double with spaces', 'test[ "only" ]("a", f);'],
    ['bracket template', 'describe[`todo`]("a");'],
    ['xit', 'xit("a", f);'],
    ['xdescribe', 'xdescribe("a", f);'],
    ['fit', 'fit("a", f);'],
    ['fdescribe', 'fdescribe("a", f);'],
  ])('finds %s', (_label, code) => {
    expect(findSkips(code).length).toBeGreaterThan(0);
  });

  it.each([
    ['a plain test', 'it("a", f); describe("b", () => { test("c", f); });'],
    ['an each form', 'it.each([1])("a", f);'],
    ['a word that only starts with a modifier', 'it.skipped(x);'],
    ['a commented-out skip, once stripped', stripComments('// it.skip("a", f);\nit("a", f);')],
  ])('does not find a skip in %s', (_label, code) => {
    expect(findSkips(code)).toEqual([]);
  });
});