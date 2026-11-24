import { describe, expect, expectTypeOf, it } from 'vitest';
import { PROBLEMS, PROBLEM_NAMES, PROBLEM_STATUS, problemResponses } from '../problems.js';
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
