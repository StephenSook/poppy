import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PROBLEM_NAMES, problemSchema } from '../problems.js';
import { shippedRoutes } from '../src/index.js';

/**
 * Feature: api-contract, Property 1: Every response carries a request id.
 * **Validates: Requirements 9.1, 9.2, 9.3**
 *
 * Every JSON response schema of every shipped route (every status, every union branch) and every
 * registered problem schema has a required `requestId` of at most 128 characters. The two non-JSON
 * responses (P4 the OpenAPI document, P11 export file bytes) declare the required X-Request-Id header.
 */

const NUM_RUNS = 200;

/** P4 and P11: verbatim file responses, which carry the id as a header instead of a body member. */
const HEADER_ROUTE_IDS = new Set(['get /v1/openapi.json', 'get /v1/exports/{releaseId}/{fileName}']);

const JSON_MEDIA = new Set(['application/json', 'application/problem+json']);

interface ResponseObject {
  readonly headers?: z.ZodType;
  readonly content?: Record<string, { readonly schema: z.ZodType }>;
}

/** Every object branch of a schema, through unions and discriminated unions. */
function branches(schema: z.ZodType): z.ZodObject[] {
  const options = (schema as unknown as { options?: readonly z.ZodType[] }).options;
  if (Array.isArray(options)) return options.flatMap((o) => branches(o));
  if (schema instanceof z.ZodObject) return [schema];
  throw new Error('response schema branch is not an object schema');
}

interface Target {
  readonly label: string;
  readonly branch: z.ZodObject;
}

const targets: Target[] = [];
const headerTargets: { label: string; headers: z.ZodType | undefined }[] = [];

for (const r of shippedRoutes) {
  const responses = (r.route as unknown as { responses: Record<string, ResponseObject> }).responses;
  for (const [status, res] of Object.entries(responses)) {
    const media = Object.entries(res.content ?? {});
    if (media.length === 0) throw new Error(`${r.id} ${status} has no content`);
    for (const [mediaType, { schema }] of media) {
      const isProblem = mediaType === 'application/problem+json';
      if (HEADER_ROUTE_IDS.has(r.id) && !isProblem) continue;
      if (!JSON_MEDIA.has(mediaType)) throw new Error(`${r.id} ${status} has unexpected media type ${mediaType}`);
      branches(schema).forEach((branch, i) =>
        targets.push({ label: `${r.id} ${status} ${mediaType} branch ${i}`, branch }),
      );
    }
    if (HEADER_ROUTE_IDS.has(r.id) && status === '200') {
      headerTargets.push({ label: `${r.id} ${status}`, headers: res.headers });
    }
  }
}

for (const name of PROBLEM_NAMES) {
  for (const [i, branch] of branches(problemSchema(name)).entries()) {
    targets.push({ label: `problem ${name} branch ${i}`, branch });
  }
}

interface JsonSchemaNode {
  $ref?: string;
  required?: string[];
  maxLength?: number;
  properties?: Record<string, JsonSchemaNode>;
  $defs?: Record<string, JsonSchemaNode>;
}

const resolveRef = (root: JsonSchemaNode, node: JsonSchemaNode): JsonSchemaNode => {
  if (node.$ref === undefined) return node;
  const found = root.$defs?.[node.$ref.split('/').pop() ?? ''];
  if (found === undefined) throw new Error(`unresolved $ref ${node.$ref}`);
  return resolveRef(root, found);
};

/** The output JSON schema of a branch, with a top-level $ref resolved. */
const outputSchema = (branch: z.ZodObject): { root: JsonSchemaNode; node: JsonSchemaNode } => {
  const root = z.toJSONSchema(branch, { io: 'output', unrepresentable: 'any' }) as JsonSchemaNode;
  return { root, node: resolveRef(root, root) };
};

/** Zod issues whose path starts at requestId, after parsing `{ requestId: value }` against the branch. */
const requestIdIssues = (branch: z.ZodObject, value: unknown): number => {
  const result = branch.safeParse(value === undefined ? {} : { requestId: value });
  return result.success ? 0 : result.error.issues.filter((i) => i.path[0] === 'requestId').length;
};

describe('Feature: api-contract, Property 1: every response carries a request id', () => {
  it('Feature: api-contract, Property 1 - the target set covers every shipped route and every problem', () => {
    expect(shippedRoutes).toHaveLength(18);
    expect(headerTargets).toHaveLength(2);
    expect(targets.length).toBeGreaterThan(PROBLEM_NAMES.length);
  });

  it('Feature: api-contract, Property 1 - requestId is a required member of every JSON response branch', () => {
    for (const { label, branch } of targets) {
      expect(Object.keys(branch.shape), label).toContain('requestId');
      expect(requestIdIssues(branch, undefined), `${label}: missing requestId must be refused`).toBeGreaterThan(0);
      expect(outputSchema(branch).node.required ?? [], label).toContain('requestId');
    }
  });

  it('Feature: api-contract, Property 1 - requestId is accepted when 1 to 128 characters and refused when longer or empty', () => {
    const inBounds = fc.string({ minLength: 1, maxLength: 128 });
    const tooLong = fc.string({ minLength: 129, maxLength: 400 });
    fc.assert(
      fc.property(fc.constantFrom(...targets), inBounds, tooLong, (t, ok, long) => {
        expect(requestIdIssues(t.branch, ok), `${t.label}: ${ok.length} chars`).toBe(0);
        expect(requestIdIssues(t.branch, long), `${t.label}: ${long.length} chars`).toBeGreaterThan(0);
        expect(requestIdIssues(t.branch, ''), `${t.label}: empty`).toBeGreaterThan(0);
        expect(requestIdIssues(t.branch, 7), `${t.label}: non-string`).toBeGreaterThan(0);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: api-contract, Property 1 - the output JSON schema bounds requestId at 128 characters', () => {
    for (const { label, branch } of targets) {
      const { root, node } = outputSchema(branch);
      const prop = node.properties?.requestId;
      expect(prop, label).toBeDefined();
      const maxLength = prop === undefined ? undefined : resolveRef(root, prop).maxLength;
      expect(maxLength, label).toBeLessThanOrEqual(128);
      expect(maxLength, label).toBeDefined();
    }
  });

  it('Feature: api-contract, Property 1 - P4 and P11 declare the required X-Request-Id header', () => {
    for (const { label, headers } of headerTargets) {
      expect(headers, label).toBeInstanceOf(z.ZodObject);
      const shape = (headers as z.ZodObject).shape;
      expect(Object.keys(shape), label).toContain('X-Request-Id');
      const field = shape['X-Request-Id'] as z.ZodType;
      expect(field.safeParse(undefined).success, `${label}: header must be required`).toBe(false);
      fc.assert(
        fc.property(fc.string({ minLength: 1, maxLength: 128 }), (id) => field.safeParse(id).success),
        { numRuns: NUM_RUNS },
      );
      expect(field.safeParse('x'.repeat(129)).success, `${label}: header bounded`).toBe(false);
    }
  });
});
