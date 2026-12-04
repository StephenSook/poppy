import { describe, expect, it } from 'vitest';
import { PROBLEMS } from '../problems.js';
import { buildOpenApiDocument } from '../scripts/generate-openapi.js';
import { CALLER_CLASSES, practiceRoutes, publicRoutes, registry, shippedRoutes, voterRoutes } from '../src/index.js';

const PUBLIC_EXPECTED = [
  'get /v1/health',
  'get /v1/health/db',
  'get /v1/status',
  'get /v1/openapi.json',
  'get /v1/arenas',
  'get /v1/rounds/{roundId}',
  'get /v1/verdicts',
  'get /v1/rounds/{roundId}/verdict',
  'get /v1/exports/{releaseId}',
  'get /v1/exports/{releaseId}/{fileName}',
];
const VOTER_EXPECTED = [
  'post /v1/invitations/redeem',
  'post /v1/rounds/{roundId}/seat',
  'get /v1/rounds/{roundId}/seat/next-pair',
  'post /v1/rounds/{roundId}/ballots',
  'get /v1/rounds/{roundId}/seat/progress',
  'get /v1/rounds/{roundId}/seat/reveal',
];
const JUDGE_EXPECTED = [
  'get /v1/rounds/{roundId}/practice/next-pair',
  'post /v1/rounds/{roundId}/practice/ballots',
];

describe('route registry', () => {
  it('ships exactly the public, voter and judge groups', () => {
    expect(registry.shippedGroups.map((g) => g.name)).toEqual(['public', 'voter', 'judge']);
  });

  it('ships exactly the ten public routes, six voter routes and two judge routes', () => {
    const [pub, voter, judge] = registry.shippedGroups;
    expect(pub?.routes.map((r) => r.id).sort()).toEqual([...PUBLIC_EXPECTED].sort());
    expect(voter?.routes.map((r) => r.id).sort()).toEqual([...VOTER_EXPECTED].sort());
    expect(judge?.routes.map((r) => r.id).sort()).toEqual([...JUDGE_EXPECTED].sort());
    expect(shippedRoutes).toHaveLength(publicRoutes.length + voterRoutes.length + practiceRoutes.length);
    expect(shippedRoutes).toHaveLength(18);
  });

  it('puts every route path under /v1', () => {
    for (const r of shippedRoutes) expect(r.path.startsWith('/v1')).toBe(true);
  });

  it('gives every route exactly one caller class, and no route is listed twice', () => {
    expect(new Set(shippedRoutes.map((r) => r.id)).size).toBe(shippedRoutes.length);
    for (const r of shippedRoutes) {
      expect(CALLER_CLASSES.filter((c) => c === r.callerClass)).toHaveLength(1);
    }
    expect(registry.shippedGroups.flatMap((g) => g.routes.map((r) => r.callerClass))).toEqual([
      ...Array<string>(10).fill('public'),
      ...Array<string>(6).fill('voter'),
      ...Array<string>(2).fill('judge'),
    ]);
  });

  it('holds no PLANNED route (P5, P12, creator, buyer, webhook), and practice paths are judge-only', () => {
    const planned = /\/(docs|task-commitments|creator|creators|buyer|buyers|webhooks?|stripe)(\/|$)/i;
    for (const r of shippedRoutes) expect(planned.test(r.path), r.id).toBe(false);
    for (const r of shippedRoutes) {
      if (/\/practice(\/|$)/.test(r.path)) expect(r.callerClass, r.id).toBe('judge');
    }
    expect(CALLER_CLASSES).toEqual(['public', 'voter', 'judge']);
    expect(Object.keys(registry)).toEqual(['shippedGroups']);
  });
});

/**
 * Derived from each route's own method and path template, not from a copied list, so a future
 * route cannot leave a request part unchecked: every route declares a strict query, strict params
 * naming exactly its path parameters (and none without them), and, for POST, a strict body.
 */
describe('every request part of every shipped route is checked', () => {
  type Parser = { safeParse: (v: unknown) => { success: boolean } };
  const partsOf = (route: unknown) =>
    ((route as { request?: Record<string, unknown> }).request ?? {}) as {
      query?: Parser;
      params?: Parser & { shape?: Record<string, unknown> };
      body?: { content?: Record<string, { schema?: Parser }> };
    };
  const pathParams = (path: string): string[] => [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1] as string);

  it('every shipped route declares a strict query schema', () => {
    for (const r of shippedRoutes) {
      const q = partsOf(r.route).query;
      expect(q, `${r.id} has no query schema`).toBeDefined();
      expect(q?.safeParse({}).success, r.id).toBe(true);
      expect(q?.safeParse({ unexpectedQueryKey: '1' }).success, `${r.id} accepts an unknown query key`).toBe(false);
    }
  });

  it('a route with path parameters declares strict params naming exactly them, and only such a route does', () => {
    for (const r of shippedRoutes) {
      const names = pathParams(r.path);
      const params = partsOf(r.route).params;
      if (names.length === 0) {
        expect(params, `${r.id} declares params without path parameters`).toBeUndefined();
        continue;
      }
      expect(params, `${r.id} has no params schema`).toBeDefined();
      expect(Object.keys(params?.shape ?? {}).sort(), r.id).toEqual([...names].sort());
      const sample = Object.fromEntries(names.map((n) => [n, n === 'fileName' ? 'manifest.json' : 'a1']));
      expect(params?.safeParse(sample).success, r.id).toBe(true);
      expect(params?.safeParse({ ...sample, unexpectedParam: 'x' }).success, `${r.id} accepts an extra param`).toBe(false);
    }
  });

  it('every POST route declares a strict JSON body', () => {
    const posts = shippedRoutes.filter((r) => r.method === 'post');
    expect(posts.length).toBeGreaterThan(0);
    for (const r of posts) {
      const schema = partsOf(r.route).body?.content?.['application/json']?.schema;
      expect(schema, `${r.id} has no JSON body schema`).toBeDefined();
      expect(schema?.safeParse({ unexpectedBodyKey: 1 }).success, `${r.id} accepts an unknown body key`).toBe(false);
    }
  });
});

/**
 * The expected set is derived from the route's own request parts, not from any problem list:
 * a route that declares params, query, headers or a body can fail validation with 422, so it
 * must list validation-error. The check runs on the route object and on the published document.
 */
describe('validation-error on every route with a request part', () => {
  const doc = buildOpenApiDocument() as {
    paths: Record<
      string,
      Record<string, { parameters?: unknown[]; requestBody?: unknown; responses: Record<string, unknown> }>
    >;
  };

  const declaresRequestPart = (route: unknown): boolean => {
    const req = (route as { request?: Record<string, unknown> }).request ?? {};
    return ['params', 'query', 'headers', 'body', 'cookies'].some((part) => req[part] !== undefined);
  };

  it('every shipped route that declares a request part lists validation-error', () => {
    const expected = shippedRoutes.filter((r) => declaresRequestPart(r.route)).map((r) => r.id);
    // Every shipped route declares at least a strict query, so the set is not empty.
    expect(expected.length).toBeGreaterThan(0);
    const missing = expected.filter((id) => !PROBLEMS['validation-error'].routes.includes(id));
    expect(missing).toEqual([]);
  });

  it('a route that declares no request part is not listed (the rule is derived, not copied)', () => {
    const listed = PROBLEMS['validation-error'].routes;
    const expected = new Set(shippedRoutes.filter((r) => declaresRequestPart(r.route)).map((r) => r.id));
    expect(listed.filter((id) => !expected.has(id))).toEqual([]);
  });

  it('the published document gives 422 validation-error to every operation with parameters or a body', () => {
    const missing: string[] = [];
    let checked = 0;
    for (const r of shippedRoutes) {
      const op = doc.paths[r.path]?.[r.method];
      expect(op, r.id).toBeDefined();
      if (op === undefined) continue;
      if ((op.parameters?.length ?? 0) === 0 && op.requestBody === undefined) continue;
      checked += 1;
      if (!JSON.stringify(op.responses['422'] ?? null).includes('validation-error')) missing.push(r.id);
    }
    expect(checked).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });
});
