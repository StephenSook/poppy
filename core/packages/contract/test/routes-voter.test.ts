import { describe, expect, it } from 'vitest';
import { PROBLEMS } from '../problems.js';
import { checkSchemaKeys } from '../src/guards/forbidden-keys.js';
import {
  BallotRecordedResponse,
  NextPairResponse,
  RedeemBody,
  RedeemResponse,
  SeatProgressResponse,
  SeatResponse,
  VOTER_SECURITY_SCHEME,
  claimSeat,
  getNextPair,
  getSeatProgress,
  redeemInvitation,
  submitBallot,
  voterRoutes,
} from '../src/routes/voter.js';

// Synthetic, labelled fixtures. Not real votes, users or tokens.
const pair = { pairId: 'p1', leftOutputId: 'o1', rightOutputId: 'o2', leftOutput: 'a', rightOutput: 'b' };
const seat = { status: 'open', castCount: 1, ballotCount: 4, deadlineAt: '2030-01-01T00:00:00Z' };

type Parser = { safeParse: (v: unknown) => { success: boolean } };

describe('route set', () => {
  it('declares five routes under /v1 with the right methods and paths', () => {
    expect(voterRoutes.map((r) => `${r.method} ${r.path}`)).toEqual([
      'post /v1/invitations/redeem',
      'post /v1/rounds/{roundId}/seat',
      'get /v1/rounds/{roundId}/seat/next-pair',
      'post /v1/rounds/{roundId}/ballots',
      'get /v1/rounds/{roundId}/seat/progress',
    ]);
  });

  it('requires the voter bearer on V2 to V5 and none on V1', () => {
    expect((redeemInvitation as { security?: unknown }).security).toBeUndefined();
    for (const r of [claimSeat, getNextPair, submitBallot, getSeatProgress]) {
      expect((r as { security?: unknown }).security).toEqual([{ [VOTER_SECURITY_SCHEME]: [] }]);
    }
  });

  it('requires Idempotency-Key on V2 and declares none on V4', () => {
    const headersOf = (r: { request?: unknown }) => (r.request as { headers?: unknown } | undefined)?.headers;
    const h = headersOf(claimSeat) as Parser;
    expect(h.safeParse({}).success).toBe(false);
    expect(h.safeParse({ 'idempotency-key': 'k-1' }).success).toBe(true);
    for (const r of [redeemInvitation, getNextPair, submitBallot, getSeatProgress]) {
      expect(headersOf(r)).toBeUndefined();
    }
  });

  it('records each route with the problems it lists', () => {
    expect(PROBLEMS['idempotency-key-reused'].routes).toContain('post /v1/rounds/{roundId}/seat');
    expect(PROBLEMS['idempotency-key-reused'].routes).not.toContain('post /v1/rounds/{roundId}/ballots');
    expect(PROBLEMS['conflict-round-state'].routes).toContain('post /v1/rounds/{roundId}/ballots');
    expect(PROBLEMS['unauthorized'].routes).toContain('get /v1/rounds/{roundId}/seat/progress');
    expect(PROBLEMS['not-found'].routes).toContain('post /v1/invitations/redeem');
  });

  it('refuses an unknown query parameter on the routes with a query', () => {
    for (const r of [claimSeat, getNextPair, submitBallot, getSeatProgress]) {
      const q = r.request?.query as unknown as Parser;
      expect(q.safeParse({}).success).toBe(true);
      expect(q.safeParse({ extra: '1' }).success).toBe(false);
    }
  });

  it('refuses an unknown path parameter', () => {
    const p = getNextPair.request?.params as unknown as Parser;
    expect(p.safeParse({ roundId: 'r1' }).success).toBe(true);
    expect(p.safeParse({ roundId: 'r1', x: 1 }).success).toBe(false);
  });
});

describe('RedeemBody', () => {
  it('accepts the one field and refuses an extra key or an empty code', () => {
    expect(RedeemBody.safeParse({ invitationCode: 'code' }).success).toBe(true);
    expect(RedeemBody.safeParse({ invitationCode: 'code', extra: 1 }).success).toBe(false);
    expect(RedeemBody.safeParse({ invitationCode: '' }).success).toBe(false);
    expect(RedeemBody.safeParse({}).success).toBe(false);
  });
});

describe('submit ballot request', () => {
  const body = submitBallot.request?.body?.content?.['application/json']?.schema as unknown as Parser;
  it('accepts exactly pairId, ballotToken and choice and refuses an extra key', () => {
    const ok = { pairId: 'p1', ballotToken: 't1', choice: 'left' };
    expect(body.safeParse(ok).success).toBe(true);
    expect(body.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(body.safeParse({ ...ok, choice: 'both' }).success).toBe(false);
  });
});

describe('RedeemResponse', () => {
  const ok = { requestId: 'r1', sessionToken: 'tok', expiresAt: '2030-01-01T00:00:00Z', role: 'voter' };
  it('accepts a voter session and refuses another role or a missing requestId', () => {
    expect(RedeemResponse.safeParse(ok).success).toBe(true);
    expect(RedeemResponse.safeParse({ ...ok, role: 'creator' }).success).toBe(false);
    const { requestId: _r, ...without } = ok;
    expect(RedeemResponse.safeParse(without).success).toBe(false);
  });
});

describe('seat responses', () => {
  it('accept a seat with each status and refuse another status or a negative count', () => {
    for (const status of ['open', 'finished', 'expired']) {
      for (const schema of [SeatResponse, SeatProgressResponse]) {
        expect(schema.safeParse({ requestId: 'r1', seat: { ...seat, status } }).success).toBe(true);
      }
    }
    expect(SeatResponse.safeParse({ requestId: 'r1', seat: { ...seat, status: 'filled' } }).success).toBe(false);
    expect(SeatProgressResponse.safeParse({ requestId: 'r1', seat: { ...seat, castCount: -1 } }).success).toBe(false);
    expect(SeatProgressResponse.safeParse({ requestId: 'r1', seat: { ...seat, deadlineAt: 'soon' } }).success).toBe(false);
  });
});

describe('NextPairResponse', () => {
  it('accepts the pair branch with a ballot token', () => {
    expect(NextPairResponse.safeParse({ requestId: 'r1', status: 'pair', pair, ballotToken: 't1' }).success).toBe(true);
  });
  it('refuses the pair branch without a token, or with a sixth PairView key', () => {
    expect(NextPairResponse.safeParse({ requestId: 'r1', status: 'pair', pair }).success).toBe(false);
    expect(
      NextPairResponse.safeParse({ requestId: 'r1', status: 'pair', pair: { ...pair, side: 'left' }, ballotToken: 't1' })
        .success,
    ).toBe(false);
  });
  it('accepts seat-done and refuses an unknown status', () => {
    expect(NextPairResponse.safeParse({ requestId: 'r1', status: 'seat-done' }).success).toBe(true);
    expect(NextPairResponse.safeParse({ requestId: 'r1', status: 'waiting' }).success).toBe(false);
  });
});

describe('BallotRecordedResponse', () => {
  it('holds requestId and recorded: true only', () => {
    expect(Object.keys(BallotRecordedResponse.shape).sort()).toEqual(['recorded', 'requestId']);
    expect(BallotRecordedResponse.safeParse({ requestId: 'r1', recorded: true }).success).toBe(true);
    expect(BallotRecordedResponse.safeParse({ requestId: 'r1', recorded: false }).success).toBe(false);
  });
  it('has no reveal member, and a reveal key is dropped from parsed output', () => {
    expect(Object.keys(BallotRecordedResponse.shape)).not.toContain('reveal');
    const r = BallotRecordedResponse.safeParse({ requestId: 'r1', recorded: true, reveal: 'workflow' });
    expect(r.success && 'reveal' in r.data).toBe(false);
  });
});

describe('blinding at schema level', () => {
  it('keeps every voter response inside its forbidden-key allowlist', () => {
    const schemas = {
      NextPairResponse,
      BallotRecordedResponse,
      SeatResponse,
      SeatProgressResponse,
      RedeemResponse,
    };
    for (const [id, schema] of Object.entries(schemas)) {
      expect(checkSchemaKeys(schema, id), id).toEqual({ ok: true, offending: [], missingAllowlist: false });
    }
  });
});
