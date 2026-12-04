import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PROBLEMS } from '../problems.js';
import { buildOpenApiDocument } from '../scripts/generate-openapi.js';
import { voterResponse } from '../src/common.js';
import { PairViewSchema } from '../src/engine-aligned.js';
import { checkSchemaKeys, findForbiddenKeys } from '../src/guards/forbidden-keys.js';
import {
  BallotRecordedResponse,
  ClaimSeatBody,
  NextPairResponse,
  RedeemBody,
  RedeemResponse,
  SeatProgressResponse,
  SeatResponse,
  VOTER_PATHS,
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
  it('declares six routes under /v1 with the right methods and paths', () => {
    expect(voterRoutes.map((r) => `${r.method} ${r.path}`)).toEqual([
      'post /v1/invitations/redeem',
      'post /v1/rounds/{roundId}/seat',
      'get /v1/rounds/{roundId}/seat/next-pair',
      'post /v1/rounds/{roundId}/ballots',
      'get /v1/rounds/{roundId}/seat/progress',
      'get /v1/rounds/{roundId}/seat/reveal',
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

  it('refuses an unknown query parameter on every voter route, V1 included', () => {
    for (const r of [redeemInvitation, claimSeat, getNextPair, submitBallot, getSeatProgress]) {
      const q = r.request?.query as unknown as Parser | undefined;
      expect(q, `${r.method} ${r.path}`).toBeDefined();
      expect(q?.safeParse({}).success).toBe(true);
      expect(q?.safeParse({ extra: '1' }).success).toBe(false);
    }
  });

  it('refuses an unknown path parameter', () => {
    const p = getNextPair.request?.params as unknown as Parser;
    expect(p.safeParse({ roundId: 'r1' }).success).toBe(true);
    expect(p.safeParse({ roundId: 'r1', x: 1 }).success).toBe(false);
  });
});

describe('V2 request body', () => {
  const body = claimSeat.request?.body;
  const schema = body?.content?.['application/json']?.schema as unknown as Parser;

  it('is a strict empty JSON body that may be absent', () => {
    expect(schema).toBe(ClaimSeatBody);
    expect(body?.required).toBe(false);
    expect(schema.safeParse({}).success).toBe(true);
  });

  it('refuses {"seatId":"s2"} and any other field', () => {
    expect(schema.safeParse({ seatId: 's2' }).success).toBe(false);
    expect(schema.safeParse({ anything: 1 }).success).toBe(false);
    expect(schema.safeParse('x').success).toBe(false);
    expect(schema.safeParse(null).success).toBe(false);
  });

  it('is published as a closed empty object in openapi', () => {
    const doc = buildOpenApiDocument() as {
      components: { schemas: Record<string, { additionalProperties?: unknown; properties?: unknown }> };
      paths: Record<string, Record<string, { requestBody?: { required?: boolean; content: Record<string, { schema: { $ref?: string } }> } }>>;
    };
    const rb = doc.paths[VOTER_PATHS.seat]?.['post']?.requestBody;
    expect(rb).toBeDefined();
    expect(rb?.required).not.toBe(true);
    expect(rb?.content['application/json']?.schema.$ref).toBe('#/components/schemas/ClaimSeatBody');
    expect(doc.components.schemas['ClaimSeatBody']?.additionalProperties).toBe(false);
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
  it('has no reveal member, and a reveal key is refused', () => {
    expect(Object.keys(BallotRecordedResponse.shape)).not.toContain('reveal');
    const r = BallotRecordedResponse.safeParse({ requestId: 'r1', recorded: true, reveal: 'workflow' });
    expect(r.success).toBe(false);
  });
});

/** Validate against the published JSON schema in openapi.json, not through Zod. */
describe('published voter response schemas are closed', () => {
  const doc = buildOpenApiDocument() as {
    components: { schemas: Record<string, unknown> };
    paths: Record<string, Record<string, { responses: Record<string, { content?: Record<string, { schema: unknown }> }> }>>;
  };
  const validatorFor = (path: string, method: string) => {
    const schema = doc.paths[path]?.[method]?.responses['200']?.content?.['application/json']?.schema;
    const text = JSON.stringify({ ...(schema as object), $defs: doc.components.schemas }).replaceAll(
      '#/components/schemas/',
      '#/$defs/',
    );
    const compiled = z.fromJSONSchema(JSON.parse(text) as Parameters<typeof z.fromJSONSchema>[0]);
    return (value: unknown): boolean => compiled.safeParse(value).success;
  };

  const nextPair = VOTER_PATHS.nextPair;
  const ballots = VOTER_PATHS.ballots;
  const goodPair = { requestId: 'r', status: 'pair', pair, ballotToken: 't' };

  it('refuses the raw ballot response with workflowId and seatId', () => {
    const v = validatorFor(ballots, 'post');
    expect(v({ requestId: 'r', recorded: true })).toBe(true);
    expect(v({ requestId: 'r', recorded: true, workflowId: 'w1', seatId: 's1' })).toBe(false);
  });

  it('refuses extra keys on every branch and on the nested pair and seat', () => {
    const v = validatorFor(nextPair, 'get');
    expect(v(goodPair)).toBe(true);
    expect(v({ ...goodPair, extra: 1 })).toBe(false);
    expect(v({ ...goodPair, pair: { ...pair, side: 'left' } })).toBe(false);
    expect(v({ requestId: 'r', status: 'seat-done' })).toBe(true);
    expect(v({ requestId: 'r', status: 'seat-done', extra: 1 })).toBe(false);
  });

  it('refuses extra keys on the seat, progress and redeem responses', () => {
    const okSeat = { ...seat, status: 'open' };
    const progress = validatorFor(VOTER_PATHS.progress, 'get');
    expect(progress({ requestId: 'r', seat: okSeat })).toBe(true);
    expect(progress({ requestId: 'r', seat: { ...okSeat, seatId: 's1' } })).toBe(false);
    expect(progress({ requestId: 'r', seat: okSeat, extra: 1 })).toBe(false);
    const claim = validatorFor(VOTER_PATHS.seat, 'post');
    expect(claim({ requestId: 'r', seat: { ...okSeat, extra: 1 } })).toBe(false);
    const redeem = validatorFor(VOTER_PATHS.redeem, 'post');
    const ok = { requestId: 'r', sessionToken: 't', expiresAt: '2030-01-01T00:00:00Z', role: 'voter' };
    expect(redeem(ok)).toBe(true);
    expect(redeem({ ...ok, workflowId: 'w' })).toBe(false);
  });

  it('refuses the seat-done branch carrying a token, in the published schema', () => {
    const v = validatorFor(nextPair, 'get');
    expect(v({ requestId: 'r', status: 'seat-done', ballotToken: 'old-token' })).toBe(false);
  });
});

describe('findForbiddenKeys on NextPairResponse branches', () => {
  it('reports a ballotToken on the seat-done branch', () => {
    expect(
      findForbiddenKeys({ requestId: 'r', status: 'seat-done', ballotToken: 'old-token' }, { schemaId: 'NextPairResponse' }),
    ).toEqual(['ballotToken']);
  });
  it('accepts both valid branches', () => {
    expect(
      findForbiddenKeys({ requestId: 'r', status: 'pair', pair, ballotToken: 't' }, { schemaId: 'NextPairResponse' }),
    ).toEqual([]);
    expect(findForbiddenKeys({ requestId: 'r', status: 'seat-done' }, { schemaId: 'NextPairResponse' })).toEqual([]);
  });
  it('reports pair.ballotToken and accepts the root ballotToken', () => {
    expect(
      findForbiddenKeys(
        { requestId: 'r', status: 'pair', pair: { ...pair, ballotToken: 'other-token' }, ballotToken: 't' },
        { schemaId: 'NextPairResponse' },
      ),
    ).toEqual(['pair.ballotToken']);
  });
  it('reports a pair key placed at the root and a root key placed inside seat', () => {
    expect(
      findForbiddenKeys({ requestId: 'r', status: 'pair', pair, ballotToken: 't', pairId: 'p' }, { schemaId: 'NextPairResponse' }),
    ).toEqual(['pairId']);
    const seat = { status: 'open', castCount: 0, ballotCount: 0, deadlineAt: '2030-01-01T00:00:00Z' };
    expect(findForbiddenKeys({ requestId: 'r', seat }, { schemaId: 'SeatResponse' })).toEqual([]);
    expect(
      findForbiddenKeys({ requestId: 'r', seat: { ...seat, requestId: 'x' } }, { schemaId: 'SeatResponse' }),
    ).toEqual(['seat.requestId']);
    expect(
      findForbiddenKeys({ requestId: 'r', seat, castCount: 1 }, { schemaId: 'SeatProgressResponse' }),
    ).toEqual(['castCount']);
  });
  it('reports a root key named "pair.pairId", and the real nested pair.pairId still passes', () => {
    const good = { requestId: 'r', status: 'pair', pair, ballotToken: 't' };
    expect(findForbiddenKeys(good, { schemaId: 'NextPairResponse' })).toEqual([]);
    expect(findForbiddenKeys({ ...good, 'pair.pairId': 'p' }, { schemaId: 'NextPairResponse' })).toEqual(['pair.pairId']);
    // A name holding a bracket or the array marker is one segment too.
    expect(findForbiddenKeys({ ...good, 'pair[]': 'p', 'pair[0]': 'p' }, { schemaId: 'NextPairResponse' })).toEqual([
      'pair[]',
      'pair[0]',
    ]);
  });
  it('reports a dotted root property name in a schema, at schema level', () => {
    const dotted = z.discriminatedUnion('status', [
      voterResponse({ status: z.literal('pair'), pair: PairViewSchema, ballotToken: z.string(), 'pair.pairId': z.string() }),
      voterResponse({ status: z.literal('seat-done') }),
    ]);
    const report = checkSchemaKeys(dotted, 'NextPairResponse');
    expect(report.ok).toBe(false);
    expect(report.offending).toEqual(['pair.pairId']);
  });
  it('matches array items by one marker', () => {
    const body = { requestId: 'r', recorded: true, items: [{ a: 1 }, { a: 2 }] };
    expect(findForbiddenKeys(body, { schemaId: 'BallotRecordedResponse' })).toEqual([
      'items',
      'items[0].a',
      'items[1].a',
    ]);
  });
  it('fails closed on an unknown or missing discriminator', () => {
    expect(findForbiddenKeys({ requestId: 'r', status: 'waiting' }, { schemaId: 'NextPairResponse' })).toContain('status');
    expect(findForbiddenKeys({ requestId: 'r' }, { schemaId: 'NextPairResponse' })).toContain('status');
    expect(findForbiddenKeys({}, { schemaId: 'NextPairResponse' })).toContain('status');
    expect(findForbiddenKeys('x', { schemaId: 'NextPairResponse' })).toContain('status');
  });
});

describe('checkSchemaKeys reports open or dynamic key sets', () => {
  const record = voterResponse({ status: z.literal('pair'), pair: z.record(z.string(), z.string()), ballotToken: z.string() });
  it('reports a record-typed pair', () => {
    const report = checkSchemaKeys(
      z.discriminatedUnion('status', [record, voterResponse({ status: z.literal('seat-done') })]),
      'NextPairResponse',
    );
    expect(report.ok).toBe(false);
    expect(report.offending).toContain('pair');
  });
  it('reports a catchall and a plain open object', () => {
    const catchall = z.strictObject({ requestId: z.string(), recorded: z.boolean() }).catchall(z.string());
    expect(checkSchemaKeys(catchall, 'BallotRecordedResponse').offending).toContain('(root)');
    const open = z.object({ requestId: z.string(), recorded: z.boolean() });
    expect(checkSchemaKeys(open, 'BallotRecordedResponse').ok).toBe(false);
  });
  it('reports a seat-done branch that declares a ballotToken', () => {
    const bad = z.discriminatedUnion('status', [
      voterResponse({ status: z.literal('pair'), pair: PairViewSchema, ballotToken: z.string() }),
      voterResponse({ status: z.literal('seat-done'), ballotToken: z.string() }),
    ]);
    const report = checkSchemaKeys(bad, 'NextPairResponse');
    expect(report.ok).toBe(false);
    expect(report.offending).toContain('ballotToken');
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
