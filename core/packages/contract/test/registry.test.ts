import { describe, expect, it } from 'vitest';
import { CALLER_CLASSES, publicRoutes, registry, shippedRoutes, voterRoutes } from '../src/index.js';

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
];

describe('route registry', () => {
  it('ships exactly the public and voter groups', () => {
    expect(registry.shippedGroups.map((g) => g.name)).toEqual(['public', 'voter']);
  });

  it('ships exactly the ten public routes and five voter routes', () => {
    const [pub, voter] = registry.shippedGroups;
    expect(pub?.routes.map((r) => r.id).sort()).toEqual([...PUBLIC_EXPECTED].sort());
    expect(voter?.routes.map((r) => r.id).sort()).toEqual([...VOTER_EXPECTED].sort());
    expect(shippedRoutes).toHaveLength(publicRoutes.length + voterRoutes.length);
    expect(shippedRoutes).toHaveLength(15);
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
      ...Array<string>(5).fill('voter'),
    ]);
  });

  it('holds no PLANNED route (P5, P12, practice, creator, buyer, webhook)', () => {
    const planned = /\/(docs|task-commitments|practice|creator|creators|buyer|buyers|webhooks?|stripe)(\/|$)/i;
    for (const r of shippedRoutes) expect(planned.test(r.path), r.id).toBe(false);
    expect(CALLER_CLASSES).toEqual(['public', 'voter']);
    expect(Object.keys(registry)).toEqual(['shippedGroups']);
  });
});
