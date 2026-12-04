import { z } from '@hono/zod-openapi';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { shippedRoutes } from '../src/index.js';

const NUM_RUNS = 100;
const title = 'Feature: api-contract, Property 3: Every request schema refuses unknown fields';

/**
 * Feature: api-contract, Property 3
 *
 * **Validates: Requirements 6.1, 6.2**
 *
 * Schema level only. The 422 response and the "no side effect" part belong to the services/api spec.
 */

interface RequestSchemaRef {
  readonly routeId: string;
  readonly part: 'body' | 'query';
  readonly schema: z.ZodType;
}

/** Every JSON request body schema and every query schema of every shipped route. */
function collectRequestSchemas(): RequestSchemaRef[] {
  const out: RequestSchemaRef[] = [];
  for (const { id, route } of shippedRoutes) {
    const req = (route as { request?: { query?: z.ZodType; body?: { content?: Record<string, { schema?: z.ZodType }> } } })
      .request;
    if (req?.query) out.push({ routeId: id, part: 'query', schema: req.query });
    for (const media of Object.values(req?.body?.content ?? {})) {
      if (media.schema) out.push({ routeId: id, part: 'body', schema: media.schema });
    }
  }
  return out;
}

const REQUEST_SCHEMAS = collectRequestSchemas();

/** Valid-request generators, keyed by route id and part. A route with a request schema and no entry fails the coverage test. */
const idArb = fc.string({ minLength: 1, maxLength: 40 });
const VALID: Record<string, fc.Arbitrary<Record<string, unknown>>> = {};
const NO_QUERY = fc.constant({});
for (const r of REQUEST_SCHEMAS) {
  if (r.part === 'query') VALID[`${r.routeId} query`] = NO_QUERY;
}
VALID['get /v1/verdicts query'] = fc.record(
  { cursor: idArb, limit: fc.integer({ min: 1, max: 100 }) },
  { requiredKeys: [] },
);
VALID['post /v1/invitations/redeem body'] = fc.record({ invitationCode: fc.string({ minLength: 1, maxLength: 256 }) });
VALID['post /v1/rounds/{roundId}/seat body'] = fc.constant({});
VALID['post /v1/rounds/{roundId}/ballots body'] = fc.record({
  pairId: idArb,
  ballotToken: idArb,
  choice: fc.constantFrom('left', 'right', 'tie'),
});
VALID['post /v1/rounds/{roundId}/practice/ballots body'] = fc.record({
  pairId: idArb,
  ballotToken: idArb,
  choice: fc.constantFrom('left', 'right', 'tie'),
});

const extraKeyArb = fc.oneof(
  fc.constantFrom('__proto__', 'constructor', 'toString', 'hasOwnProperty', 'prototype', '', ' ', 'ünï-キー-🙂', 'extra', 'arm', 'roundId'),
  fc.string({ maxLength: 20 }),
  fc.string({ unit: 'grapheme', minLength: 1, maxLength: 10 }),
);
const extraValueArb = fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null), fc.array(fc.string(), { maxLength: 3 }));

function withOwn(base: object, key: string, value: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
  return out;
}

/** Every object node in a JSON Schema that declares properties or is typed object. */
function objectNodes(node: unknown, found: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(node)) {
    for (const n of node) objectNodes(n, found);
  } else if (node !== null && typeof node === 'object') {
    const rec = node as Record<string, unknown>;
    if (rec.type === 'object' || 'properties' in rec) found.push(rec);
    for (const v of Object.values(rec)) objectNodes(v, found);
  }
  return found;
}

const refKey = (r: RequestSchemaRef) => `${r.routeId} ${r.part}`;

describe(title, () => {
  it(`${title} (the route registry exposes request body and query schemas to test)`, () => {
    expect(REQUEST_SCHEMAS.length).toBeGreaterThan(0);
    expect(REQUEST_SCHEMAS.some((r) => r.part === 'body')).toBe(true);
    expect(REQUEST_SCHEMAS.some((r) => r.part === 'query')).toBe(true);
    // Every shipped route declares a query schema, V1 included, so no request part reaches a handler unchecked.
    const withQuery = new Set(REQUEST_SCHEMAS.filter((r) => r.part === 'query').map((r) => r.routeId));
    const without = shippedRoutes.filter((r) => !withQuery.has(r.id)).map((r) => r.id);
    expect(without).toEqual([]);
    expect(withQuery.has('post /v1/invitations/redeem')).toBe(true);
  });

  it(`${title} (every shipped POST route declares a JSON request body schema)`, () => {
    // The design gives each shipped POST route a body: V1 and V4 carry fields, V2 is a strict empty object.
    const withBody = new Set(REQUEST_SCHEMAS.filter((r) => r.part === 'body').map((r) => r.routeId));
    const posts = shippedRoutes.filter((r) => r.method === 'post').map((r) => r.id);
    expect(posts.length).toBeGreaterThan(0);
    expect(posts.filter((id) => !withBody.has(id))).toEqual([]);
  });

  it(`${title} (every request body and query schema is strict in its JSON Schema)`, () => {
    for (const r of REQUEST_SCHEMAS) {
      const js = z.toJSONSchema(r.schema, { io: 'input' });
      const nodes = objectNodes(js);
      expect(nodes.length, refKey(r)).toBeGreaterThan(0);
      for (const n of nodes) expect(n.additionalProperties, refKey(r)).toBe(false);
    }
  });

  it(`${title} (a generator exists for every request schema, and its output is accepted)`, () => {
    for (const r of REQUEST_SCHEMAS) {
      const arb = VALID[refKey(r)];
      expect(arb, `no valid-request generator for ${refKey(r)}`).toBeDefined();
      if (!arb) continue;
      fc.assert(
        fc.property(arb, (valid) => {
          expect(r.schema.safeParse(valid).success, refKey(r)).toBe(true);
        }),
        { numRuns: NUM_RUNS },
      );
    }
  });

  it(`${title} (a valid request plus one extra key fails the request schema)`, () => {
    for (const r of REQUEST_SCHEMAS) {
      const arb = VALID[refKey(r)];
      expect(arb, `no valid-request generator for ${refKey(r)}`).toBeDefined();
      if (!arb) continue;
      fc.assert(
        fc.property(arb, extraKeyArb, extraValueArb, (valid, key, value) => {
          fc.pre(!Object.hasOwn(valid, key));
          const input = withOwn(valid, key, value);
          expect(Object.hasOwn(input, key)).toBe(true);
          expect(Object.keys(input)).toHaveLength(Object.keys(valid).length + 1);
          expect(r.schema.safeParse(input).success, refKey(r)).toBe(false);
        }),
        { numRuns: NUM_RUNS },
      );
    }
  });
});
