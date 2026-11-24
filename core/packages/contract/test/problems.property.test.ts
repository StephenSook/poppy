import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PROBLEMS,
  PROBLEM_NAMES,
  problemResponses,
  shippedRoutes,
  type ProblemName,
  type ProblemType,
} from '../src/index.js';

const NUM_RUNS = 100;

/**
 * Feature: api-contract, Property 4: The problem registry is consistent
 *
 * **Validates: Requirements 7.2, 7.3, 7.4, 7.5, 7.6**
 *
 * Order independence: problemResponses() records route ids on the shared registry.
 * This file snapshots every entry's routes array when it loads and restores it after
 * each test, so nothing here depends on, or leaks into, any other test.
 *
 * The unconditional rule "every non-reserved type has a shipped route" runs against the
 * registry once the public and voter groups are registered (task 14). The checker test
 * below proves the rule fires, using requireShipped on constructed entries.
 */
const ROUTES_AT_LOAD = new Map<ProblemName, string[]>(PROBLEM_NAMES.map((n) => [n, [...PROBLEMS[n].routes]]));
const restoreRoutes = (): void => {
  for (const n of PROBLEM_NAMES) PROBLEMS[n].routes.splice(0, PROBLEMS[n].routes.length, ...(ROUTES_AT_LOAD.get(n) ?? []));
};
afterEach(restoreRoutes);

/** The shipped-route source is an explicit input: it returns the routes the registry records for an entry. */
type ShippedRoutes = (entry: ProblemType) => readonly string[];
const recordedRoutes: ShippedRoutes = (entry) => entry.routes;

interface CheckOptions {
  /** Enforce "each type is returned by a shipped route or is reserved". */
  readonly requireShipped: boolean;
}

/** The registry rule as a pure function. Returns one message per violation. */
function registryViolations(entries: readonly ProblemType[], shipped: ShippedRoutes, opts: CheckOptions): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.type)) out.push(`${e.name}: duplicate type URI ${e.type}`);
    seen.add(e.type);
    if (!Number.isInteger(e.status) || e.status < 400 || e.status > 599) out.push(`${e.name}: status ${e.status}`);
    const routes = shipped(e);
    if (e.reserved !== undefined && routes.length > 0) out.push(`${e.name}: reserved but returned by ${routes.join(', ')}`);
    if (opts.requireShipped && e.reserved === undefined && routes.length === 0) {
      out.push(`${e.name}: not reserved and no shipped route returns it`);
    }
  }
  return out;
}

const allEntries = (): ProblemType[] => PROBLEM_NAMES.map((n) => PROBLEMS[n]);
const nameArb = fc.constantFrom(...PROBLEM_NAMES);

describe('Feature: api-contract, Property 4: The problem registry is consistent', () => {
  it('Feature: api-contract, Property 4: every non-reserved problem type is returned by at least one shipped route', () => {
    // The route groups are registered by importing the registry. Routes load before the snapshot above.
    const shippedIds = new Set(shippedRoutes.map((r) => r.id));
    expect(shippedIds.size).toBe(15);
    const returnedByShipped = (e: ProblemType): string[] => e.routes.filter((id) => shippedIds.has(id));
    fc.assert(
      fc.property(nameArb, (name) => {
        const entry = PROBLEMS[name];
        if (entry.reserved === undefined) {
          expect(returnedByShipped(entry), `${name} has no shipped route`).not.toHaveLength(0);
        } else {
          expect(returnedByShipped(entry), `${name} is reserved`).toHaveLength(0);
        }
      }),
      { numRuns: NUM_RUNS },
    );
    // Cover every name, not only the sampled ones.
    const missing = allEntries().filter((e) => e.reserved === undefined && returnedByShipped(e).length === 0);
    expect(missing.map((e) => e.name)).toEqual([]);
  });

  it('Feature: api-contract, Property 4: The problem registry is consistent (uniqueness, status, reserved has no route)', () => {
    fc.assert(
      fc.property(fc.subarray([...PROBLEM_NAMES], { minLength: 1 }), (names) => {
        const entries = names.map((n) => PROBLEMS[n]);
        expect(registryViolations(entries, recordedRoutes, { requireShipped: false })).toEqual([]);
        for (const e of entries) {
          expect(e.status).toBeGreaterThanOrEqual(400);
          expect(e.status).toBeLessThanOrEqual(599);
          if (e.reserved !== undefined) expect(e.routes).toEqual([]);
        }
      }),
      { numRuns: NUM_RUNS },
    );
    expect(new Set(allEntries().map((e) => e.type)).size).toBe(PROBLEM_NAMES.length);
  });

  it('Feature: api-contract, Property 4: The problem registry is consistent (402 entries are distinct)', () => {
    const a = PROBLEMS['insufficient-credits'];
    const b = PROBLEMS['budget-exhausted'];
    expect(a.status).toBe(402);
    expect(b.status).toBe(402);
    expect(a.name).not.toBe(b.name);
    expect(a.type).not.toBe(b.type);
    fc.assert(
      fc.property(fc.constantFrom('insufficient-credits', 'budget-exhausted'), (n) => PROBLEMS[n].status === 402),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: api-contract, Property 4: The problem registry is consistent (the checker fires on a broken registry)', () => {
    const base = PROBLEMS['not-found'];
    fc.assert(
      fc.property(fc.integer({ min: -1000, max: 1399 }).filter((s) => s < 400 || s > 599), nameArb, (badStatus, name) => {
        const broken = { ...PROBLEMS[name], status: badStatus };
        expect(registryViolations([broken], () => [], { requireShipped: false }).length).toBeGreaterThan(0);
        const dup = { ...PROBLEMS[name], routes: [] };
        expect(registryViolations([dup, dup], () => [], { requireShipped: false }).length).toBeGreaterThan(0);
        const reservedWithRoute = { ...base, reserved: { until: 'x' } };
        expect(registryViolations([reservedWithRoute], () => ['get /v1/x'], { requireShipped: false })).toHaveLength(1);
        const { reserved: _dropped, ...usedWithoutRoute } = { ...base, reserved: { until: 'x' } };
        expect(registryViolations([usedWithoutRoute], () => [], { requireShipped: true })).toHaveLength(1);
        expect(registryViolations([usedWithoutRoute], () => ['get /v1/x'], { requireShipped: true })).toEqual([]);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: api-contract, Property 4: The problem registry is consistent (problemResponses accepts registered names only)', () => {
    const anyName = fc.oneof(nameArb, fc.string({ maxLength: 20 }), fc.constantFrom('constructor', '__proto__', 'toString'));
    fc.assert(
      fc.property(fc.array(anyName, { maxLength: 8 }), (names) => {
        try {
          const bad = names.find((n) => !Object.hasOwn(PROBLEMS, n));
          const call = (): unknown => problemResponses('get /v1/property-4', names as ProblemName[]);
          if (bad === undefined) {
            const out = call() as Record<string, unknown>;
            const statuses = new Set(names.map((n) => String(PROBLEMS[n as ProblemName].status)));
            expect(new Set(Object.keys(out))).toEqual(statuses);
          } else {
            expect(call).toThrow(/get \/v1\/property-4/);
            expect(call).toThrow(bad.length === 0 ? /not in the problem registry/ : new RegExp(bad.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
          }
        } finally {
          restoreRoutes();
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: api-contract, Property 4: The problem registry is consistent (every recorded route belongs to a registered name)', () => {
    fc.assert(
      fc.property(fc.array(nameArb, { minLength: 1, maxLength: 6 }), (names) => {
        try {
          problemResponses('get /v1/property-4-recorded', names);
          for (const n of names) expect(PROBLEMS[n].routes).toContain('get /v1/property-4-recorded');
          // After a route is recorded, a reserved entry that it names would violate the rule.
          const v = registryViolations(allEntries(), recordedRoutes, { requireShipped: false });
          expect(v.length > 0).toBe(names.some((n) => PROBLEMS[n].reserved !== undefined));
        } finally {
          restoreRoutes();
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
