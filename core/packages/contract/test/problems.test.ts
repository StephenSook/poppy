import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  CONFLICT_ROUND_STATE_REASONS,
  PROBLEMS,
  PROBLEM_NAMES,
  ProblemBaseSchema,
  problemDetail,
  problemResponses,
  problemSchema,
  type ProblemName,
} from '../src/index.js';

const TABLE: Record<ProblemName, { status: number; extensions: string[]; headers: string[]; reserved?: string }> = {
  'validation-error': { status: 422, extensions: ['errors'], headers: [] },
  unauthorized: { status: 401, extensions: [], headers: ['WWW-Authenticate'] },
  forbidden: { status: 403, extensions: [], headers: [] },
  'not-found': { status: 404, extensions: [], headers: [] },
  'idempotency-key-reused': { status: 409, extensions: ['reason'], headers: [] },
  'conflict-round-state': { status: 409, extensions: ['engineCode', 'reason'], headers: [] },
  'evaluation-not-ready': { status: 409, extensions: ['evaluationState'], headers: [], reserved: 'creator spec' },
  'rate-limited': { status: 429, extensions: ['retryAfterSeconds'], headers: ['Retry-After'] },
  'budget-exhausted': { status: 402, extensions: ['scope'], headers: [], reserved: 'model-runs spec' },
  'insufficient-credits': { status: 402, extensions: [], headers: [], reserved: 'payments spec' },
  'model-refused': { status: 422, extensions: [], headers: [], reserved: 'model-runs spec' },
  'upstream-model-error': { status: 502, extensions: ['retryable'], headers: [], reserved: 'model-runs spec' },
  'service-paused': { status: 503, extensions: ['scope'], headers: [], reserved: 'model-runs spec' },
  'dependency-unavailable': { status: 503, extensions: ['dependency'], headers: [] },
  'internal-error': { status: 500, extensions: [], headers: [] },
};

describe('problem registry entries', () => {
  it('has exactly the fifteen names of the design table', () => {
    expect([...PROBLEM_NAMES].sort()).toEqual(Object.keys(TABLE).sort());
    expect(Object.keys(PROBLEMS).sort()).toEqual(Object.keys(TABLE).sort());
  });

  for (const name of PROBLEM_NAMES) {
    it(`${name}: status, URI, extensions, headers, reserved marker`, () => {
      const entry = PROBLEMS[name];
      const want = TABLE[name];
      expect(entry.name).toBe(name);
      expect(entry.status).toBe(want.status);
      expect(entry.status).toBeGreaterThanOrEqual(400);
      expect(entry.status).toBeLessThanOrEqual(599);
      expect(entry.type).toBe(`/v1/problems/${name}`);
      expect(Object.keys(entry.extensions).sort()).toEqual([...want.extensions].sort());
      expect([...entry.headers]).toEqual(want.headers);
      expect(entry.title.length).toBeGreaterThan(0);
      if (want.reserved === undefined) expect(entry.reserved).toBeUndefined();
      else expect(entry.reserved).toEqual({ until: want.reserved });
    });
  }

  it('has unique type URIs', () => {
    const uris = PROBLEM_NAMES.map((n) => PROBLEMS[n].type);
    expect(new Set(uris).size).toBe(uris.length);
  });

  it('keeps service-paused Retry-After optional', () => {
    expect([...PROBLEMS['service-paused'].optionalHeaders]).toEqual(['Retry-After']);
  });

  it('keeps budget-exhausted and insufficient-credits distinct, both 402', () => {
    const a = PROBLEMS['budget-exhausted'];
    const b = PROBLEMS['insufficient-credits'];
    expect(a.status).toBe(402);
    expect(b.status).toBe(402);
    expect(a.type).not.toBe(b.type);
    expect(a.name).not.toBe(b.name);
  });
});

describe('detail templates', () => {
  it('conflict-round-state has one template per listed reason', () => {
    expect(CONFLICT_ROUND_STATE_REASONS).toHaveLength(12);
    expect(Object.keys(PROBLEMS['conflict-round-state'].details).sort()).toEqual(
      [...CONFLICT_ROUND_STATE_REASONS].sort(),
    );
  });

  it('every template is a static non-empty string of at most 2,048 characters', () => {
    for (const name of PROBLEM_NAMES) {
      const entries = Object.entries(PROBLEMS[name].details);
      expect(entries.length).toBeGreaterThan(0);
      for (const [, text] of entries) {
        expect(typeof text).toBe('string');
        expect(text.length).toBeGreaterThan(0);
        expect(text.length).toBeLessThanOrEqual(2048);
      }
      if (name !== 'conflict-round-state' && name !== 'idempotency-key-reused') {
        expect(PROBLEMS[name].details['default']).toBeDefined();
      }
    }
  });

  it('no registry field is a function, and the lookup takes only a name and a reason', () => {
    for (const name of PROBLEM_NAMES) {
      for (const value of Object.values(PROBLEMS[name])) expect(typeof value).not.toBe('function');
      for (const value of Object.values(PROBLEMS[name].details)) expect(typeof value).not.toBe('function');
    }
    expect(problemDetail.length).toBeLessThanOrEqual(2);
  });

  it('problemDetail returns the fixed text and refuses an unknown reason', () => {
    expect(problemDetail('not-found')).toBe(PROBLEMS['not-found'].details['default']);
    expect(problemDetail('conflict-round-state', 'round-closed')).toBe(
      PROBLEMS['conflict-round-state'].details['round-closed'],
    );
    expect(() => problemDetail('conflict-round-state', 'made-up')).toThrow(/conflict-round-state/);
    expect(() => problemDetail('conflict-round-state')).toThrow(/conflict-round-state/);
  });
});

describe('ProblemBaseSchema', () => {
  const good = {
    type: '/v1/problems/not-found',
    title: 'Not found',
    status: 404,
    detail: 'The requested resource was not found.',
    instance: 'urn:request:abc',
    requestId: 'abc',
  };

  it('accepts a problem whose instance is urn:request:<requestId>', () => {
    expect(ProblemBaseSchema.safeParse(good).success).toBe(true);
  });

  it('refuses an instance that differs from urn:request:<requestId>', () => {
    const r = ProblemBaseSchema.safeParse({ ...good, instance: 'urn:request:other' });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.path).toEqual(['instance']);
    expect(ProblemBaseSchema.safeParse({ ...good, instance: 'abc' }).success).toBe(false);
  });

  it('bounds instance at 2,048 and requestId at 128 characters', () => {
    const longId = 'r'.repeat(129);
    expect(ProblemBaseSchema.safeParse({ ...good, requestId: longId, instance: `urn:request:${longId}` }).success).toBe(
      false,
    );
    expect(ProblemBaseSchema.safeParse({ ...good, instance: 'u'.repeat(2049) }).success).toBe(false);
    const id128 = 'r'.repeat(128);
    expect(ProblemBaseSchema.safeParse({ ...good, requestId: id128, instance: `urn:request:${id128}` }).success).toBe(
      true,
    );
  });

  it('enforces the instance rule on every entry schema, with extensions', () => {
    const schema = problemSchema('rate-limited');
    const body = {
      ...good,
      type: PROBLEMS['rate-limited'].type,
      status: 429,
      retryAfterSeconds: 3,
    };
    expect(schema.safeParse(body).success).toBe(true);
    expect(schema.safeParse({ ...body, instance: 'urn:request:x' }).success).toBe(false);
    const { retryAfterSeconds: _omit, ...missing } = body;
    expect(schema.safeParse(missing).success).toBe(false);
  });
});

describe('problemResponses', () => {
  it('declares application/problem+json keyed by status', () => {
    const out = problemResponses('get /v1/test-a', ['not-found', 'internal-error']);
    expect(Object.keys(out).sort()).toEqual(['404', '500']);
    for (const r of Object.values(out)) {
      expect(r).toBeDefined();
      if (r === undefined) continue;
      expect(Object.keys(r.content)).toEqual(['application/problem+json']);
      expect(r.description.length).toBeGreaterThan(0);
    }
  });

  it('fills ProblemType.routes', () => {
    problemResponses('get /v1/test-routes', ['forbidden']);
    problemResponses('get /v1/test-routes', ['forbidden']);
    expect(PROBLEMS['forbidden'].routes.filter((r) => r === 'get /v1/test-routes')).toHaveLength(1);
  });

  it('refuses an unregistered name at runtime, naming the route and the problem', () => {
    expect(() => problemResponses('post /v1/thing', ['no-such-problem' as never])).toThrow(
      /post \/v1\/thing.*no-such-problem/,
    );
  });

  it('refuses an unregistered name at the type level', () => {
    // @ts-expect-error 'no-such-problem' is not a ProblemName
    const call = (): unknown => problemResponses('x', ['no-such-problem']);
    expect(call).toThrow();
  });

  it('merges names that share a status instead of overwriting', () => {
    const out = problemResponses('post /v1/test-merge', ['conflict-round-state', 'idempotency-key-reused']);
    const schema = out[409]?.content['application/problem+json'].schema as z.ZodType;
    const json = JSON.stringify(z.toJSONSchema(schema, { io: 'output' }));
    expect(json).toContain('/v1/problems/conflict-round-state');
    expect(json).toContain('/v1/problems/idempotency-key-reused');

    const both = problemResponses('post /v1/test-402', ['budget-exhausted', 'insufficient-credits']);
    expect(Object.keys(both)).toEqual(['402']);
    const json402 = JSON.stringify(
      z.toJSONSchema(both[402]?.content['application/problem+json'].schema as z.ZodType, { io: 'output' }),
    );
    expect(json402).toContain('/v1/problems/budget-exhausted');
    expect(json402).toContain('/v1/problems/insufficient-credits');
  });

  it('merges 503 and keeps a shared header optional unless every entry requires it', () => {
    const out = problemResponses('get /v1/test-503', ['service-paused', 'dependency-unavailable']);
    expect(Object.keys(out)).toEqual(['503']);
    const headers = out[503]?.headers;
    expect(headers).toBeDefined();
    expect(headers?.safeParse({}).success).toBe(true);
  });

  it('requires a header every entry carries', () => {
    const out = problemResponses('get /v1/test-401', ['unauthorized']);
    expect(out[401]?.headers?.safeParse({}).success).toBe(false);
    expect(out[401]?.headers?.safeParse({ 'WWW-Authenticate': 'Bearer' }).success).toBe(true);
  });
});
