import { describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from '../scripts/generate-openapi.js';
import { shippedRoutes } from '../src/registry.js';

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

/** Pairs as "METHOD path". */
function documentPairs(doc: Record<string, unknown>): Set<string> {
  const pairs = new Set<string>();
  const paths = (doc['paths'] ?? {}) as Record<string, Record<string, unknown>>;
  for (const [path, item] of Object.entries(paths)) {
    for (const method of Object.keys(item)) {
      if (METHODS.includes(method)) pairs.add(`${method.toUpperCase()} ${path}`);
    }
  }
  return pairs;
}

/** Messages naming each pair present in only one set. */
function differences(inDocument: Set<string>, registered: Set<string>): string[] {
  const out: string[] = [];
  for (const pair of inDocument) if (!registered.has(pair)) out.push(`in document only: ${pair}`);
  for (const pair of registered) if (!inDocument.has(pair)) out.push(`registered only: ${pair}`);
  return out.sort();
}

describe('generated OpenAPI document', () => {
  const doc = buildOpenApiDocument();

  it('declares OpenAPI 3.1.<patch>', () => {
    expect(doc['openapi']).toMatch(/^3\.1\.\d+$/);
  });

  it('lists exactly the registered shipped routes', () => {
    const registered = new Set(shippedRoutes.map((r) => `${r.method.toUpperCase()} ${r.path}`));
    expect(differences(documentPairs(doc), registered)).toEqual([]);
    expect(registered.size).toBe(15);
  });

  it('holds no PLANNED route', () => {
    const planned = /\/(practice|creator|buyer|webhooks?|docs|tasks\/commitments)\b/;
    const offenders = [...documentPairs(doc)].filter((pair) => planned.test(pair));
    expect(offenders).toEqual([]);
  });

  it('the difference check names a pair present in only one set', () => {
    expect(differences(new Set(['GET /v1/a', 'GET /v1/b']), new Set(['GET /v1/b', 'POST /v1/c']))).toEqual([
      'in document only: GET /v1/a',
      'registered only: POST /v1/c',
    ]);
  });
});
