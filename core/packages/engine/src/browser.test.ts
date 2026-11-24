import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as browser from './browser.js';
import * as server from './index.js';

const INTERNAL_HELPERS = ['translateChoice', 'armResultToChoice', 'translateBallotRecord', 'recordBallot', 'checkRoundDeadline'];

// Exports that take or return a PrivateMapping, a seed, a seeded generator or sealed task text.
const SERVER_ONLY_FUNCTIONS = [
  'assignSides',
  'buildPairView',
  'buildPracticePair',
  'buildSchedule',
  'countedRoundSeed',
  'createGenerator',
  'createPracticeGenerator',
  'isRetired',
  'practiceSeed',
  'redactForCreator',
  'REDACTED_TEXT',
  'resolveGenerator',
  'tally',
  'translateRecordedBallot',
];

// Types that carry a mapping, a seed or a generator.
const SERVER_ONLY_TYPES = [
  'PrivateMapping',
  'BuiltPair',
  'TallyHistoryEntry',
  'SideAssignment',
  'SidePlacement',
  'SeatPairInput',
  'Seed',
  'SeededGenerator',
  'CountedRoundSeed',
  'PracticeSeed',
  'ArmResult',
];

function names(mod: object): string[] {
  return Object.keys(mod).sort();
}

/** The source of an entry file with comments removed, so the doc comment cannot hide or fake a name. */
function code(file: string): string {
  const text = readFileSync(new URL(file, import.meta.url), 'utf8');
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

describe('entry points', () => {
  it('the browser entry exports every server function except the server-only ones', () => {
    const expected = names(server).filter((n) => !SERVER_ONLY_FUNCTIONS.includes(n));
    expect(names(browser)).toEqual(expected);
  });

  it('the browser entry does not export seeds, generators, mappings or the internal helpers', () => {
    for (const name of [...SERVER_ONLY_FUNCTIONS, ...INTERNAL_HELPERS]) {
      expect(Object.keys(browser), name).not.toContain(name);
    }
  });

  it('no entry point exports an internal helper, and counted ballots have one writer', () => {
    for (const name of INTERNAL_HELPERS) {
      expect(Object.keys(server), name).not.toContain(name);
      expect(Object.keys(browser), name).not.toContain(name);
    }
    expect(typeof browser.recordSeatBallot).toBe('function');
    expect(typeof server.recordSeatBallot).toBe('function');
  });

  it('the browser entry source names no server-only type, module or helper', () => {
    const src = code('./browser.ts');
    for (const name of [...SERVER_ONLY_TYPES, ...SERVER_ONLY_FUNCTIONS, ...INTERNAL_HELPERS]) {
      expect(new RegExp(`\\b${name}\\b`).test(src), `${name} in browser.ts`).toBe(false);
    }
    for (const mod of ['./seeds.js', './random.js', './sides.js', './tally.js', './translate.js', './heldout.js']) {
      expect(src.includes(`'${mod}'`), `${mod} in browser.ts`).toBe(false);
    }
  });

  it('the server entry source exports no internal helper', () => {
    const src = code('./index.ts');
    for (const name of INTERNAL_HELPERS) expect(new RegExp(`\\b${name}\\b`).test(src), name).toBe(false);
  });

  it('the package maps the browser entry to browser.ts', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { exports: Record<string, string> };
    expect(pkg.exports['./browser']).toBe('./src/browser.ts');
    expect(pkg.exports['.']).toBe('./src/index.ts');
  });
});
