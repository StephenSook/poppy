import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  NextPracticePairResponse,
  PRACTICE_PATHS,
  PracticeBallotResponse,
  getNextPracticePair,
  practiceRoutes,
  submitPracticeBallot,
} from '../src/routes/practice.js';
import { RedeemResponse, RevealResponse } from '../src/routes/voter.js';

// Synthetic, labelled fixtures. Not real votes, users or tokens.
const pair = { pairId: 'p1', leftOutputId: 'o1', rightOutputId: 'o2', leftOutput: 'a', rightOutput: 'b' };
const x3 = { requestId: 'r1', pair, ballotToken: 't1' };
const x4 = { requestId: 'r1', recorded: true, reveal: { workflowOutputId: 'o1' } };

describe('practice route set', () => {
  it('declares X3 and X4 under /v1 with the judge bearer and no Idempotency-Key', () => {
    expect(practiceRoutes.map((r) => `${r.method} ${r.path}`)).toEqual([
      'get /v1/rounds/{roundId}/practice/next-pair',
      'post /v1/rounds/{roundId}/practice/ballots',
    ]);
    expect(Object.values(PRACTICE_PATHS).every((p) => p.startsWith('/v1/'))).toBe(true);
    for (const r of [getNextPracticePair, submitPracticeBallot]) {
      expect((r as { security?: unknown }).security).toEqual([{ judgeBearer: [] }]);
      expect((r.request as { headers?: unknown }).headers).toBeUndefined();
    }
  });

  it('X4 request body accepts exactly pairId, ballotToken and choice', () => {
    const body = submitPracticeBallot.request?.body?.content?.['application/json']?.schema as unknown as {
      safeParse: (v: unknown) => { success: boolean };
    };
    const ok = { pairId: 'p1', ballotToken: 't1', choice: 'left' };
    expect(body.safeParse(ok).success).toBe(true);
    expect(body.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(body.safeParse({ ...ok, choice: 'both' }).success).toBe(false);
  });
});

describe('X3 NextPracticePairResponse', () => {
  it('accepts a pair with a ballot token', () => {
    expect(NextPracticePairResponse.safeParse(x3).success).toBe(true);
  });
  it('rejects a missing token, a missing requestId, a missing pair and unknown fields', () => {
    expect(NextPracticePairResponse.safeParse({ ...x3, ballotToken: '' }).success).toBe(false);
    expect(NextPracticePairResponse.safeParse({ pair, ballotToken: 't1' }).success).toBe(false);
    expect(NextPracticePairResponse.safeParse({ requestId: 'r1', ballotToken: 't1' }).success).toBe(false);
    expect(NextPracticePairResponse.safeParse({ ...x3, extra: 1 }).success).toBe(false);
    expect(NextPracticePairResponse.safeParse({ ...x3, pair: { ...pair, workflowOutputId: 'o1' } }).success).toBe(
      false,
    );
  });
});

describe('X4 PracticeBallotResponse', () => {
  it('accepts a recorded ballot whose reveal holds only workflowOutputId', () => {
    expect(PracticeBallotResponse.safeParse(x4).success).toBe(true);
  });
  it('rejects unknown fields at the top level and inside reveal', () => {
    expect(PracticeBallotResponse.safeParse({ ...x4, extra: 1 }).success).toBe(false);
    expect(
      PracticeBallotResponse.safeParse({ ...x4, reveal: { workflowOutputId: 'o1', side: 'left' } }).success,
    ).toBe(false);
  });
  it('rejects a missing or empty reveal, recorded other than true, and a missing requestId', () => {
    expect(PracticeBallotResponse.safeParse({ requestId: 'r1', recorded: true }).success).toBe(false);
    expect(PracticeBallotResponse.safeParse({ ...x4, reveal: {} }).success).toBe(false);
    expect(PracticeBallotResponse.safeParse({ ...x4, reveal: { workflowOutputId: '' } }).success).toBe(false);
    expect(PracticeBallotResponse.safeParse({ ...x4, recorded: false }).success).toBe(false);
    expect(PracticeBallotResponse.safeParse({ recorded: true, reveal: x4.reveal }).success).toBe(false);
  });
});

describe('RevealResponse', () => {
  const ballot = { pairId: 'p1', choice: 'left', workflowOutputId: 'o1' };
  it('accepts available:false with no ballots member', () => {
    expect(RevealResponse.safeParse({ requestId: 'r1', available: false }).success).toBe(true);
  });
  it('rejects available:false carrying a ballots member', () => {
    expect(RevealResponse.safeParse({ requestId: 'r1', available: false, ballots: [] }).success).toBe(false);
  });
  it('accepts available:true with ballots, including an empty list', () => {
    expect(RevealResponse.safeParse({ requestId: 'r1', available: true, ballots: [ballot] }).success).toBe(true);
    expect(RevealResponse.safeParse({ requestId: 'r1', available: true, ballots: [] }).success).toBe(true);
  });
  it('rejects available:true without ballots, a bad choice, and unknown fields', () => {
    expect(RevealResponse.safeParse({ requestId: 'r1', available: true }).success).toBe(false);
    expect(
      RevealResponse.safeParse({ requestId: 'r1', available: true, ballots: [{ ...ballot, choice: 'both' }] }).success,
    ).toBe(false);
    expect(
      RevealResponse.safeParse({ requestId: 'r1', available: true, ballots: [{ ...ballot, extra: 1 }] }).success,
    ).toBe(false);
    expect(RevealResponse.safeParse({ requestId: 'r1', available: true, ballots: [], extra: 1 }).success).toBe(false);
    expect(RevealResponse.safeParse({ requestId: 'r1', available: false, extra: 1 }).success).toBe(false);
    expect(RevealResponse.safeParse({ available: false }).success).toBe(false);
  });
});

describe('RedeemResponse role', () => {
  const ok = { requestId: 'r1', sessionToken: 'tok', expiresAt: '2030-01-01T00:00:00Z' };
  it('accepts voter and judge and rejects other roles', () => {
    expect(RedeemResponse.safeParse({ ...ok, role: 'voter' }).success).toBe(true);
    expect(RedeemResponse.safeParse({ ...ok, role: 'judge' }).success).toBe(true);
    for (const role of ['creator', 'guest', 'admin', '', 'Judge']) {
      expect(RedeemResponse.safeParse({ ...ok, role }).success).toBe(false);
    }
  });
});

describe('new contract files name no app', () => {
  it('routes/practice.ts and routes/voter.ts hold no app folder name', () => {
    for (const file of ['../src/routes/practice.ts', '../src/routes/voter.ts']) {
      const text = readFileSync(new URL(file, import.meta.url), 'utf8');
      // Built at runtime so this file never spells an app name (the engine text scan refuses them in core/).
      for (const kind of ['design', 'writing']) expect(text).not.toContain(`${kind}-arena`);
    }
  });
});
