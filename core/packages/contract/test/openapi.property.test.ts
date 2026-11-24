import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { OPENAPI_FILE_URL, buildOpenApiDocument, renderOpenApi } from '../scripts/generate-openapi.js';
import { shippedRoutes, registry } from '../src/registry.js';

const NUM_RUNS = 100;
const title = 'Feature: api-contract, Property 5: Generated OpenAPI equals the committed file';

/**
 * Feature: api-contract, Property 5: Generated OpenAPI equals the committed file
 *
 * Generating twice gives identical bytes that equal the committed openapi.json. The document
 * declares 3.1.x, every path starts with /v1, and the (method, path) set equals the registered
 * routes. Varying the registration order of the route groups never changes the bytes.
 *
 * **Validates: Requirements 2.1, 2.2, 2.3, 3.1**
 */

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
const committed = readFileSync(fileURLToPath(OPENAPI_FILE_URL), 'utf8');
const registered = shippedRoutes.map((r) => `${r.method.toUpperCase()} ${r.path}`).sort();

const orderArb = fc.shuffledSubarray([...registry.shippedGroups], {
  minLength: registry.shippedGroups.length,
  maxLength: registry.shippedGroups.length,
});

describe(title, () => {
  it('bytes are stable, equal the committed file, whatever the group order', () => {
    fc.assert(
      fc.property(orderArb, (groups) => {
        const first = renderOpenApi(groups);
        expect(renderOpenApi(groups)).toBe(first);
        expect(first).toBe(committed);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('declares 3.1.x, every path under /v1, pairs equal the registered routes', () => {
    fc.assert(
      fc.property(orderArb, (groups) => {
        const doc = buildOpenApiDocument(groups);
        expect(doc['openapi']).toMatch(/^3\.1\.\d+$/);
        const paths = (doc['paths'] ?? {}) as Record<string, Record<string, unknown>>;
        const pairs: string[] = [];
        for (const [path, item] of Object.entries(paths)) {
          expect(path.startsWith('/v1')).toBe(true);
          for (const m of Object.keys(item)) if (METHODS.includes(m)) pairs.push(`${m.toUpperCase()} ${path}`);
        }
        expect(pairs.sort()).toEqual(registered);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
