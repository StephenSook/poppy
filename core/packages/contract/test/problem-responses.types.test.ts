import { OpenAPIHono, type z } from '@hono/zod-openapi';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { PROBLEMS, PROBLEM_NAMES, PROBLEM_STATUS, problemResponses, type ProblemBodyOf as ProblemBody } from '../problems.js';
import { getVerdict, getHealth } from '../src/routes/public.js';
import { claimSeat } from '../src/routes/voter.js';

/** Strict identity: true only when A and B are the same type. */
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;

/** Compiles only when the type argument is `true`. */
function assertTrue<_T extends true>(): void {}

type Responses<R extends { responses: unknown }> = R['responses'];

describe('problemResponses has literal status keys', () => {
  it('getVerdict documents 404, 422, 429 and 500 as keys next to 200, and no other status', () => {
    type Keys = keyof Responses<typeof getVerdict>;
    assertTrue<Equal<Keys, 200 | 404 | 422 | 429 | 500>>();
    expectTypeOf<Responses<typeof getVerdict>>().toHaveProperty(404);
    // @ts-expect-error 418 is not a documented status of this route
    expectTypeOf<Responses<typeof getVerdict>>().toHaveProperty(418);
    // @ts-expect-error 503 is not a documented status of getVerdict
    const undocumented: Responses<typeof getVerdict>[503] = undefined;
    void undocumented;
    // A key's value is a problem response, not an index-signature fallback.
    expectTypeOf<Responses<typeof getVerdict>[404]['content']>().toHaveProperty('application/problem+json');
  });

  it('a route whose names share a status gets one key for that status', () => {
    type Keys = keyof Responses<typeof claimSeat>;
    assertTrue<Equal<Keys, 200 | 401 | 403 | 404 | 409 | 422 | 429 | 500>>();
    expect(true).toBe(true);
  });

  it('getHealth documents only 200, 422 and 500', () => {
    assertTrue<Equal<keyof Responses<typeof getHealth>, 200 | 422 | 500>>();
    expect(true).toBe(true);
  });

  it('the return type is keyed by the literal statuses of the names it is given', () => {
    const r = problemResponses('get /v1/x', ['not-found', 'conflict-round-state', 'idempotency-key-reused']);
    assertTrue<Equal<keyof typeof r, 404 | 409>>();
    expect(Object.keys(r).sort()).toEqual(['404', '409']);
  });
});

describe('problem response bodies are typed per problem', () => {
  type BodyAt<R extends { responses: unknown }, S extends keyof Responses<R>> = Responses<R>[S] extends {
    content: { 'application/problem+json': { schema: infer Schema extends z.ZodType } };
  }
    ? z.infer<Schema>
    : never;

  // Synthetic, labelled fixture: a correct not-found problem body.
  const notFound: ProblemBody<'not-found'> = {
    type: '/v1/problems/not-found',
    title: 'Not found',
    status: 404,
    detail: 'The requested resource was not found.',
    instance: 'urn:request:req-1',
    requestId: 'req-1',
  };

  it('the 404 key of getVerdict carries the not-found problem body type', () => {
    assertTrue<Equal<BodyAt<typeof getVerdict, 404>, ProblemBody<'not-found'>>>();
    const ok: BodyAt<typeof getVerdict, 404> = notFound;
    // @ts-expect-error a 404 body without type, title, status, detail, instance and requestId is refused
    const bad: BodyAt<typeof getVerdict, 404> = { ok: true };
    void bad;
    // @ts-expect-error a body with another problem's type URI is refused at 404
    const wrongType: BodyAt<typeof getVerdict, 404> = { ...notFound, type: '/v1/problems/internal-error' };
    void wrongType;
    expect(problemResponses('get /v1/x', ['not-found'])[404].content['application/problem+json'].schema.safeParse(ok).success).toBe(true);
  });

  it('a shared status is the union of the bodies of the names under it', () => {
    type Body409 = BodyAt<typeof claimSeat, 409>;
    assertTrue<Equal<Body409, ProblemBody<'idempotency-key-reused' | 'conflict-round-state'>>>();
    expect(true).toBe(true);
  });

  it('a getVerdict handler cannot return a 404 body that misses the problem fields', () => {
    const app = new OpenAPIHono();
    // @ts-expect-error { ok: true } is not a not-found problem body, so the handler does not match the route type
    app.openapi(getVerdict, (c) => c.json({ ok: true }, 404));
    app.openapi(getVerdict, (c) => c.json(notFound, 404));
    expect(true).toBe(true);
  });
});

describe('PROBLEM_STATUS', () => {
  it('equals the status of every PROBLEMS entry, so the literal keys match the runtime keys', () => {
    expect(Object.keys(PROBLEM_STATUS).sort()).toEqual([...PROBLEM_NAMES].sort());
    for (const name of PROBLEM_NAMES) expect(PROBLEM_STATUS[name], name).toBe(PROBLEMS[name].status);
  });

  it('the runtime keys of each shipped route equal the literal keys the type names', () => {
    const keys = (r: { responses: Record<string, unknown> }) => Object.keys(r.responses).sort();
    expect(keys(getVerdict)).toEqual(['200', '404', '422', '429', '500']);
    expect(keys(getHealth)).toEqual(['200', '422', '500']);
    expect(keys(claimSeat)).toEqual(['200', '401', '403', '404', '409', '422', '429', '500']);
  });
});
