import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as browser from './browser.js';
import * as server from './index.js';

const INTERNAL_HELPERS = ['translateChoice', 'armResultToChoice', 'translateBallotRecord', 'recordBallot', 'checkRoundDeadline'];

// The only runtime values a voter page needs.
const BROWSER_VALUES = [
  'DEFAULT_RESAMPLE_COUNT',
  'DEFAULT_ROUND_PLAN',
  'ENGINE_ERROR_CODES',
  'GATE_PERCENTILES_BP',
  'MAX_RESAMPLE_COUNT',
  'MAX_TASKS_PER_WORKFLOW_PER_SEAT',
  'PERCENTILE_METHOD',
  'computeRatingVerdict',
  'engineError',
  'parsePairView',
  'parseRatingVerdict',
  'recomputeRatingVerdict',
  'serializePairView',
  'serializeRatingVerdict',
  'validatePlan',
];

// The only types a voter page needs.
const BROWSER_TYPES = [
  'AttemptEntry',
  'BoundaryFlag',
  'Choice',
  'EngineError',
  'EngineErrorCode',
  'PairView',
  'PartialRoundPlan',
  'RatingHashFn',
  'RatingInput',
  'RatingRecord',
  'RatingResult',
  'RatingVerdict',
  'RatingWorkflowEntry',
  'Result',
  'RoundPlan',
  'VoterBallotSubmission',
  'WinShare',
];

const RATING_VALUES = [
  'DEFAULT_RESAMPLE_COUNT',
  'GATE_PERCENTILES_BP',
  'MAX_RESAMPLE_COUNT',
  'PERCENTILE_METHOD',
  'computeRatingVerdict',
  'parseRatingVerdict',
  'recomputeRatingVerdict',
  'serializeRatingVerdict',
];

const RATING_INTERNALS = ['computeWith', 'drawTaskIndex', 'drawMultiplicities', 'rankFor'];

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

// Round state operations. A RoundState links every ballot to its workflow, task, pair and seat.
const ROUND_STATE_FUNCTIONS = [
  'advance',
  'closeSeat',
  'createReplacementSeat',
  'createRoundState',
  'decideSeatExclusion',
  'emptyRoundState',
  'excludeSeat',
  'recordSeatBallot',
  'requestSeat',
  'requestVerdictInput',
  'restoreRoundState',
  'roundStatus',
  'selectVerdictBallots',
  'validateExclusionRules',
];

// Types that carry a mapping, a seed, a generator or round state.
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
  'RoundState',
  'RecordedBallot',
  'Ballot',
  'VerdictRequestRecord',
  'VerdictBallots',
  'SeatState',
  'SeatScheduleEntry',
];

function names(mod: object): string[] {
  return Object.keys(mod).sort();
}

/** The source of an entry file with comments removed, so the doc comment cannot hide or fake a name. */
function code(file: string): string {
  const text = readFileSync(new URL(file, import.meta.url), 'utf8');
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/** Every name in the `export { ... }` and `export type { ... }` lists of a source file. */
function exportedNames(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/g)) {
    for (const part of (m[1] as string).split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop();
      if (name !== undefined && name.length > 0) out.push(name);
    }
  }
  return out.sort();
}

describe('entry points', () => {
  it('the browser entry exports exactly the voter page values', () => {
    expect(names(browser)).toEqual([...BROWSER_VALUES].sort());
    for (const name of BROWSER_VALUES) expect(Object.keys(server), name).toContain(name);
  });

  it('the browser entry source exports exactly the voter page values and types, with no export *', () => {
    const src = code('./browser.ts');
    expect(src).not.toMatch(/export\s*\*/);
    expect(exportedNames(src)).toEqual([...BROWSER_VALUES, ...BROWSER_TYPES].sort());
  });

  it('the browser entry exports no round state operation', () => {
    for (const name of ROUND_STATE_FUNCTIONS) {
      expect(Object.keys(server), name).toContain(name);
      expect(Object.keys(browser), name).not.toContain(name);
    }
  });

  it('the browser entry does not export seeds, generators, mappings or the internal helpers', () => {
    for (const name of [...SERVER_ONLY_FUNCTIONS, ...INTERNAL_HELPERS]) {
      expect(Object.keys(browser), name).not.toContain(name);
    }
  });

  it('no entry point exports an internal helper, and counted ballots have one writer on the server', () => {
    for (const name of INTERNAL_HELPERS) {
      expect(Object.keys(server), name).not.toContain(name);
      expect(Object.keys(browser), name).not.toContain(name);
    }
    expect(typeof server.recordSeatBallot).toBe('function');
  });

  it('the browser entry source names no server-only type, round state operation, module or helper', () => {
    const src = code('./browser.ts');
    for (const name of [...SERVER_ONLY_TYPES, ...SERVER_ONLY_FUNCTIONS, ...ROUND_STATE_FUNCTIONS, ...INTERNAL_HELPERS]) {
      expect(new RegExp(`\\b${name}\\b`).test(src), `${name} in browser.ts`).toBe(false);
    }
    for (const mod of [
      './seeds.js',
      './random.js',
      './sides.js',
      './tally.js',
      './translate.js',
      './heldout.js',
      './ballots.js',
      './seats.js',
      './exclusion.js',
      './release.js',
      './round.js',
      './evidence.js',
      './restore.js',
      './verdict.js',
      './complete.js',
      './schedule.js',
    ]) {
      expect(src.includes(`'${mod}'`), `${mod} in browser.ts`).toBe(false);
    }
  });

  it('the server entry source exports no internal helper', () => {
    const src = code('./index.ts');
    for (const name of INTERNAL_HELPERS) expect(new RegExp(`\\b${name}\\b`).test(src), name).toBe(false);
  });

  it('each rating value is the same function or constant in both entries, and the internals are in neither', () => {
    const b = browser as Record<string, unknown>;
    const s = server as Record<string, unknown>;
    for (const name of RATING_VALUES) {
      expect(b[name], name).toBeDefined();
      expect(b[name] === s[name], `${name} identity`).toBe(true);
    }
    for (const name of RATING_INTERNALS) {
      expect(Object.keys(server), name).not.toContain(name);
      expect(Object.keys(browser), name).not.toContain(name);
    }
  });

  it('the package maps the browser entry to browser.ts', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { exports: Record<string, string> };
    expect(pkg.exports['./browser']).toBe('./src/browser.ts');
    expect(pkg.exports['.']).toBe('./src/index.ts');
  });
});
