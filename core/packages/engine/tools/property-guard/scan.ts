/**
 * Shared helpers for the property guards. Pure string functions: no file reads, so a guard
 * decides what to read and these decide what the text means.
 */

export const MIN_NUM_RUNS = 100;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Source with line and block comments removed. Comment text inside a string or template literal
 * is kept. A removed block comment leaves a space (and its newlines) so tokens do not join.
 */
export function stripComments(text: string): string {
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i] as string;
    const next = text[i + 1];
    if (c === '/' && next === '/') {
      while (i < n && text[i] !== '\n') i++;
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      const body = text.slice(i, stop);
      out += ' ' + body.replace(/[^\n]/g, '');
      i = stop;
    } else if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < n) {
        const d = text[j] as string;
        if (d === '\\') {
          j += 2;
          continue;
        }
        if (d === c) break;
        // A quote that never closes on its line is not a string (for example a regex literal).
        if (d === '\n' && c !== '`') break;
        j++;
      }
      out += text.slice(i, Math.min(j + 1, n));
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** The distinct property numbers tagged "Feature: <feature>, Property N" in the text, ascending. */
export function tagNumbers(text: string, feature: string): number[] {
  const found = new Set<number>();
  const re = new RegExp(`Feature: ${escapeRegExp(feature)}, Property (\\d+)\\b`, 'g');
  for (const m of text.matchAll(re)) found.add(Number(m[1]));
  return [...found].sort((a, b) => a - b);
}

/** Maps each tagged property number to the names of the files that carry it. */
export function tagHomes(
  files: readonly { readonly name: string; readonly text: string }[],
  feature: string,
): Map<number, string[]> {
  const homes = new Map<number, string[]>();
  for (const f of files) {
    for (const n of tagNumbers(f.text, feature)) homes.set(n, [...(homes.get(n) ?? []), f.name]);
  }
  return homes;
}

/** Top-level `const NAME = <integer>;` declarations. A name declared twice with different values is dropped. */
export function numericConstants(text: string): Map<string, number> {
  const consts = new Map<string, number>();
  const conflicted = new Set<string>();
  const re = /\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*(\d[\d_]*)\s*(?:;|$)/gm;
  for (const m of text.matchAll(re)) {
    const name = m[1] as string;
    const value = Number((m[2] as string).replace(/_/g, ''));
    if (consts.has(name) && consts.get(name) !== value) conflicted.add(name);
    consts.set(name, value);
  }
  for (const name of conflicted) consts.delete(name);
  return consts;
}

/** The argument text of every `fc.assert(...)` call, taken by matching parentheses. */
export function findAssertCalls(text: string): string[] {
  const calls: string[] = [];
  for (const m of text.matchAll(/\bfc\s*\.\s*assert\s*\(/g)) {
    const start = m.index + m[0].length;
    let depth = 1;
    let i = start;
    while (i < text.length && depth > 0) {
      const c = text[i] as string;
      if (c === '"' || c === "'" || c === '`') {
        i++;
        while (i < text.length && text[i] !== c) i += text[i] === '\\' ? 2 : 1;
      } else if (c === '(') depth++;
      else if (c === ')') depth--;
      i++;
    }
    calls.push(text.slice(start, depth === 0 ? i - 1 : i));
  }
  return calls;
}

export type RunsResult =
  | { readonly ok: true; readonly value: number; readonly raw: string }
  | { readonly ok: false; readonly reason: string };

/**
 * Resolves the `numRuns` of one assert call. Accepts a number literal or an identifier naming a
 * numeric constant. Refuses an expression, a missing numRuns, more than one numRuns, and a name
 * that is not a known numeric constant.
 */
export function resolveNumRuns(call: string, constants: ReadonlyMap<string, number>): RunsResult {
  const uses = [...call.matchAll(/\bnumRuns\b/g)].length;
  if (uses === 0) return { ok: false, reason: 'no numRuns' };
  if (uses > 1) return { ok: false, reason: 'more than one numRuns' };
  const m = /\bnumRuns\s*:\s*([A-Za-z_$][\w$]*|\d[\d_]*)\s*(?=[,}])/.exec(call);
  if (!m) return { ok: false, reason: 'numRuns is an expression or shorthand, not a number or a named constant' };
  const raw = m[1] as string;
  if (/^\d/.test(raw)) return { ok: true, value: Number(raw.replace(/_/g, '')), raw };
  const value = constants.get(raw);
  if (value === undefined) return { ok: false, reason: `numRuns ${raw} is not a known numeric constant` };
  return { ok: true, value, raw };
}

/** One result per `fc.assert` in the (comment-stripped) text, in source order. */
export function resolveAssertRuns(text: string): RunsResult[] {
  const constants = numericConstants(text);
  return findAssertCalls(text).map((call) => resolveNumRuns(call, constants));
}

const MODIFIERS = 'skip|skipIf|runIf|todo|only|fails';
const QUOTE = '["\'\\x60]';
const ANY_MEMBER = `(?:\\s*\\.\\s*[A-Za-z_]\\w*|\\s*\\[\\s*${QUOTE}[^"'\\x60]*${QUOTE}\\s*\\])`;
const MOD_MEMBER = `(?:\\s*\\.\\s*(?:${MODIFIERS})\\b|\\s*\\[\\s*${QUOTE}\\s*(?:${MODIFIERS})\\s*${QUOTE}\\s*\\])`;
const MODIFIER_RE = new RegExp(`\\b(?:it|test|describe|suite)\\b${ANY_MEMBER}*?${MOD_MEMBER}`, 'g');
const PREFIXED_RE = /\b(?:xit|xtest|xdescribe|fit|fdescribe)\s*[(.]/g;

/**
 * Every skip, only, todo, skipIf, runIf or fails use on it, test, describe or suite, and every
 * xit, xtest, xdescribe, fit and fdescribe call. Covers dot form, bracket form and a modifier on
 * the next line. Pass comment-stripped text so a commented-out modifier is not reported.
 */
export function findSkips(text: string): string[] {
  const hits: string[] = [];
  for (const m of text.matchAll(MODIFIER_RE)) hits.push(m[0].replace(/\s+/g, ' '));
  for (const m of text.matchAll(PREFIXED_RE)) hits.push(m[0].replace(/\s+/g, ' '));
  return hits;
}
