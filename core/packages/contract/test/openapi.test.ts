import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from '../scripts/generate-openapi.js';
import { shippedRoutes } from '../src/registry.js';
import { PRACTICE_PATHS } from '../src/routes/practice.js';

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
    expect(registered.size).toBe(18);
  });

  it('holds no PLANNED route', () => {
    const planned = /\/(practice|creator|buyer|webhooks?|docs|tasks\/commitments)\b/;
    // The two practice routes are shipped now (judge class); any other practice path is still PLANNED.
    const shippedPractice = new Set<string>([PRACTICE_PATHS.nextPair, PRACTICE_PATHS.ballots]);
    const offenders = [...documentPairs(doc)].filter(
      (pair) => planned.test(pair) && !shippedPractice.has(pair.slice(pair.indexOf(' ') + 1)),
    );
    expect(offenders).toEqual([]);
  });

  it('still holds every one of the 15 paths shipped before practice', () => {
    const before = [
      '/v1/health',
      '/v1/health/db',
      '/v1/status',
      '/v1/openapi.json',
      '/v1/arenas',
      '/v1/rounds/{roundId}',
      '/v1/verdicts',
      '/v1/rounds/{roundId}/verdict',
      '/v1/exports/{releaseId}',
      '/v1/exports/{releaseId}/{fileName}',
      '/v1/invitations/redeem',
      '/v1/rounds/{roundId}/seat',
      '/v1/rounds/{roundId}/seat/next-pair',
      '/v1/rounds/{roundId}/ballots',
      '/v1/rounds/{roundId}/seat/progress',
    ];
    expect(before).toHaveLength(15);
    const paths = Object.keys((doc['paths'] ?? {}) as Record<string, unknown>);
    for (const path of before) expect(paths).toContain(path);
  });

  it('holds the three paths added by practice and reveal', () => {
    const paths = Object.keys((doc['paths'] ?? {}) as Record<string, unknown>);
    expect(paths).toContain('/v1/rounds/{roundId}/practice/next-pair');
    expect(paths).toContain('/v1/rounds/{roundId}/practice/ballots');
    expect(paths).toContain('/v1/rounds/{roundId}/seat/reveal');
  });

  it('defines the judgeBearer security scheme', () => {
    const components = (doc['components'] ?? {}) as Record<string, Record<string, unknown>>;
    expect(components['securitySchemes']).toHaveProperty('judgeBearer');
  });

  it('keeps the RedeemResponse role enum exactly voter and judge', () => {
    const components = (doc['components'] ?? {}) as Record<string, Record<string, any>>;
    expect(components['schemas']?.['RedeemResponse']?.properties?.role?.enum).toEqual(['voter', 'judge']);
  });

  it('requires arenaKind on the ArenaListResponse item in the committed openapi.json', () => {
    const text = readFileSync(fileURLToPath(new URL('../openapi.json', import.meta.url)), 'utf8');
    const committed = JSON.parse(text) as {
      components: { schemas: Record<string, { properties: { arenas: { items: { required: string[]; properties: Record<string, unknown> } } } }> };
    };
    const item = committed.components.schemas['ArenaListResponse']?.properties.arenas.items;
    expect(item?.required).toContain('arenaKind');
    expect(item?.properties).toHaveProperty('arenaKind');
  });

  it('the difference check names a pair present in only one set', () => {
    expect(differences(new Set(['GET /v1/a', 'GET /v1/b']), new Set(['GET /v1/b', 'POST /v1/c']))).toEqual([
      'in document only: GET /v1/a',
      'registered only: POST /v1/c',
    ]);
  });
});
