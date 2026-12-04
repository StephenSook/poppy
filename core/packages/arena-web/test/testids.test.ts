import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanBannedWords } from '../../checks/src/scanBannedWords.js';
import {
  JUDGE_DOOR_TEST_IDS,
  PRACTICE_SCREEN_STATES,
  PRACTICE_SCREEN_TEST_IDS,
  REVEAL_STATES,
  REVEAL_TEST_IDS,
  SEAT_PROGRESS_TEST_IDS,
  VERDICT_BLOCK_TEST_IDS,
  VOTE_SCREEN_STATES,
  VOTE_SCREEN_TEST_IDS,
  surfaceAttrs,
  transition,
} from '../src/index.ts';
import type { ArenaEvent, ArenaState, RevealContext, VoterKind } from '../src/index.ts';

const packageRoot = resolve(import.meta.dirname, '..');
const repoRoot = resolve(packageRoot, '..', '..', '..');

const ctx = (voterKind: VoterKind, availability: boolean): RevealContext => ({
  voterKind,
  availability,
});
const open = (voterKind: VoterKind, availability: boolean): ArenaEvent => ({
  type: 'OPEN_REVEAL_LINK',
  context: ctx(voterKind, availability),
});
const updated = (voterKind: VoterKind, availability: boolean): ArenaEvent => ({
  type: 'AVAILABILITY_UPDATED',
  context: ctx(voterKind, availability),
});
const next = (voterKind: VoterKind): ArenaEvent => ({ type: 'NEXT_PAIR', voterKind });

describe('Testid_Contract lists', () => {
  it('holds the exact vote screen and reveal state lists', () => {
    expect([...VOTE_SCREEN_STATES]).toEqual([
      'loading',
      'pair-ready',
      'submitting',
      'recorded',
      'seat-done',
      'error',
    ]);
    expect([...REVEAL_STATES]).toEqual(['reveal-pending', 'reveal-shown']);
  });

  it('holds the exact id lists', () => {
    expect([...VOTE_SCREEN_TEST_IDS]).toEqual([
      'vote-screen',
      'vote-option-a',
      'vote-option-b',
      'vote-submit',
    ]);
    expect([...REVEAL_TEST_IDS]).toEqual(['reveal-view', 'reveal-link']);
    expect([...SEAT_PROGRESS_TEST_IDS]).toEqual(['seat-progress', 'seat-progress-count']);
    expect([...VERDICT_BLOCK_TEST_IDS]).toEqual(['verdict-block', 'verdict-label', 'verdict-icon']);
    expect([...JUDGE_DOOR_TEST_IDS]).toEqual(['judge-door', 'judge-door-enter']);
    expect([...PRACTICE_SCREEN_TEST_IDS]).toEqual([
      'practice-screen',
      'practice-option-a',
      'practice-option-b',
      'practice-choice-left',
      'practice-choice-right',
      'practice-choice-tie',
      'practice-next',
    ]);
    expect([...PRACTICE_SCREEN_STATES]).toEqual([
      'loading',
      'pair-ready',
      'submitting',
      'reveal-shown',
      'error',
    ]);
    expect((PRACTICE_SCREEN_STATES as readonly string[]).includes('exhausted')).toBe(false);
  });

  it('has no duplicate ids or states', () => {
    const ids = [
      ...VOTE_SCREEN_TEST_IDS,
      ...REVEAL_TEST_IDS,
      ...SEAT_PROGRESS_TEST_IDS,
      ...VERDICT_BLOCK_TEST_IDS,
      ...JUDGE_DOOR_TEST_IDS,
      ...PRACTICE_SCREEN_TEST_IDS,
    ];
    expect(new Set(ids).size).toBe(ids.length);
    const states = [...VOTE_SCREEN_STATES, ...REVEAL_STATES];
    expect(new Set(states).size).toBe(states.length);
  });

  it('names no app in testids.ts', () => {
    const listPath = resolve(repoRoot, 'docs', 'text-scan', 'app-words.json');
    const parsed = JSON.parse(readFileSync(listPath, 'utf8')) as { words: string[] };
    const text = readFileSync(resolve(packageRoot, 'testids.ts'), 'utf8');
    expect(scanBannedWords('testids.ts', text, parsed.words)).toEqual([]);
  });
});

describe('surfaceAttrs', () => {
  it('returns data-testid and data-state from the lists', () => {
    expect(surfaceAttrs('vote-screen', 'recorded')).toEqual({
      'data-testid': 'vote-screen',
      'data-state': 'recorded',
    });
    expect(surfaceAttrs('reveal-view', 'reveal-pending')).toEqual({
      'data-testid': 'reveal-view',
      'data-state': 'reveal-pending',
    });
  });

  it('rejects a value outside the lists', () => {
    const loose = surfaceAttrs as (surface: string, state: string) => unknown;
    expect(() => loose('made-up', 'loading')).toThrow(RangeError);
    expect(() => loose('vote-screen', 'made-up')).toThrow(RangeError);
  });
});

describe('transition table rows', () => {
  const rows: [string, ArenaState, ArenaEvent, ArenaState][] = [
    ['loading LOAD', 'loading', { type: 'LOAD' }, 'loading'],
    ['loading PAIR_READY', 'loading', { type: 'PAIR_READY' }, 'pair-ready'],
    ['loading SEAT_DONE', 'loading', { type: 'SEAT_DONE' }, 'seat-done'],
    ['pair-ready SUBMIT', 'pair-ready', { type: 'SUBMIT' }, 'submitting'],
    ['submitting RECORDED', 'submitting', { type: 'RECORDED' }, 'recorded'],
    ['submitting ERROR', 'submitting', { type: 'ERROR' }, 'error'],
    ['error RETRY', 'error', { type: 'RETRY' }, 'loading'],
    ['recorded NEXT_PAIR counted', 'recorded', next('counted'), 'loading'],
    ['recorded NEXT_PAIR practice', 'recorded', next('practice'), 'loading'],
    ['recorded SEAT_DONE', 'recorded', { type: 'SEAT_DONE' }, 'seat-done'],
    ['recorded OPEN practice available', 'recorded', open('practice', true), 'reveal-shown'],
    ['recorded OPEN practice unavailable', 'recorded', open('practice', false), 'recorded'],
    ['recorded OPEN counted unavailable', 'recorded', open('counted', false), 'recorded'],
    ['recorded OPEN counted available', 'recorded', open('counted', true), 'recorded'],
    ['seat-done OPEN counted available', 'seat-done', open('counted', true), 'reveal-shown'],
    ['seat-done OPEN counted unavailable', 'seat-done', open('counted', false), 'reveal-pending'],
    ['pending UPDATED available', 'reveal-pending', updated('counted', true), 'reveal-shown'],
    ['pending UPDATED unavailable', 'reveal-pending', updated('counted', false), 'reveal-pending'],
    ['shown UPDATED available', 'reveal-shown', updated('counted', true), 'reveal-shown'],
    ['shown UPDATED unavailable', 'reveal-shown', updated('counted', false), 'reveal-shown'],
    ['shown NEXT_PAIR practice', 'reveal-shown', next('practice'), 'loading'],
    ['shown NEXT_PAIR counted', 'reveal-shown', next('counted'), 'reveal-shown'],
    ['pair-ready RETRY unlisted', 'pair-ready', { type: 'RETRY' }, 'pair-ready'],
    ['seat-done NEXT_PAIR unlisted', 'seat-done', next('counted'), 'seat-done'],
    ['seat-done OPEN practice unlisted', 'seat-done', open('practice', true), 'seat-done'],
    ['error SUBMIT unlisted', 'error', { type: 'SUBMIT' }, 'error'],
  ];

  it.each(rows)('%s', (_name, from, event, to) => {
    expect(transition(from, event)).toBe(to);
  });

  it('treats a missing availability value as false', () => {
    const missing = {
      type: 'OPEN_REVEAL_LINK',
      context: { voterKind: 'practice' },
    } as unknown as ArenaEvent;
    expect(transition('recorded', missing)).toBe('recorded');
    const missingUpdate = {
      type: 'AVAILABILITY_UPDATED',
      context: { voterKind: 'counted' },
    } as unknown as ArenaEvent;
    expect(transition('reveal-pending', missingUpdate)).toBe('reveal-pending');
    const noContext = { type: 'OPEN_REVEAL_LINK' } as unknown as ArenaEvent;
    expect(transition('seat-done', noContext)).toBe('seat-done');
  });

  it('keeps reveal-shown sticky for every non-NEXT_PAIR event', () => {
    const events: ArenaEvent[] = [
      { type: 'LOAD' },
      { type: 'PAIR_READY' },
      { type: 'SUBMIT' },
      { type: 'RECORDED' },
      { type: 'SEAT_DONE' },
      { type: 'ERROR' },
      { type: 'RETRY' },
      open('practice', false),
      open('counted', false),
      updated('practice', false),
      updated('counted', true),
    ];
    for (const event of events) expect(transition('reveal-shown', event)).toBe('reveal-shown');
  });
});
