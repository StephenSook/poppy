import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FORBIDDEN_KEY_PATTERNS, findForbiddenKeys } from '../src/index.js';

const NUM_RUNS = 100;
const title = 'Feature: api-contract, Property 14: The blinded-class guard blocks a leaking body';

/**
 * Feature: api-contract, Property 14: The blinded-class guard blocks a leaking body
 *
 * Contract level only: findForbiddenKeys returns the path of every injected key and never a
 * value. The internal-error replacement of the response belongs to services/api.
 *
 * **Validates: Requirements 10.5, 10.6**
 */

const matchesForbidden = (key: string): boolean => FORBIDDEN_KEY_PATTERNS.some((p) => p.test(key));

/** Values under injected keys. Random leaves are at most 10 chars, so these never collide. */
const SENTINEL = 'SENTINEL_SECRET_VALUE_0xDEADBEEF';
const NESTED_SENTINEL = 'SENTINEL_NESTED_VALUE_0xCAFEF00D';

const forbiddenKeyArb = fc.oneof(
  fc.constantFrom(
    'arm', 'Arm', 'side', 'sideLabel', 'workflowId', 'workflowVersion', 'workflowOutputId', 'creatorId',
    'baselineFlag', 'modelName', 'roundState', 'mapping', 'seatId', 'taskId', 'pairWorkflowId',
    'left', 'right', 'tie', 'workflowWins', 'baselineWins', 'total', 'perWorkflow', 'perTask',
  ),
  fc
    .tuple(
      fc.constantFrom('workflow', 'creator', 'baseline', 'model', 'Workflow', 'MODEL'),
      fc.stringMatching(/^[a-z0-9]{0,6}$/),
      fc.stringMatching(/^[a-z0-9]{0,6}$/),
    )
    .map(([mid, a, b]) => `${a}${mid}${b}`),
);

const benignKeyArb = fc.stringMatching(/^[a-z0-9]{1,8}$/).filter((k) => !matchesForbidden(k));
const leafArb = fc.oneof(fc.string({ maxLength: 10 }), fc.integer(), fc.boolean(), fc.constant(null));
const treeArb = fc
  .letrec<{ tree: unknown }>((tie) => ({
    tree: fc.oneof(
      { depthSize: 'small', maxDepth: 4 },
      leafArb,
      fc.array(tie('tree'), { maxLength: 3 }),
      fc.dictionary(benignKeyArb, tie('tree'), { maxKeys: 3 }),
    ),
  }))
  .tree.map((t) => JSON.parse(JSON.stringify(t)) as unknown);

const isContainer = (v: unknown): v is object => typeof v === 'object' && v !== null;
const join = (base: string, key: string): string => (base === '' ? key : `${base}.${key}`);

/** Put `key` holding `payload` into the tree at a depth chosen by `steps`. Returns tree and expected path. */
function inject(
  node: unknown,
  steps: readonly number[],
  key: string,
  payload: unknown,
  path: string,
): { value: unknown; path: string } {
  const [step, ...rest] = steps;
  if (Array.isArray(node)) {
    const candidates = node.map((v, i) => [v, i] as const).filter(([v]) => isContainer(v));
    if (step !== undefined && candidates.length > 0) {
      const [child, idx] = candidates[step % candidates.length] as readonly [unknown, number];
      const r = inject(child, rest, key, payload, `${path}[${idx}]`);
      const copy = [...node];
      copy[idx] = r.value;
      return { value: copy, path: r.path };
    }
    return { value: [...node, { [key]: payload }], path: join(`${path}[${node.length}]`, key) };
  }
  if (isContainer(node)) {
    const obj = node as Record<string, unknown>;
    const candidates = Object.entries(obj).filter(([, v]) => isContainer(v));
    if (step !== undefined && candidates.length > 0) {
      const [k, child] = candidates[step % candidates.length] as readonly [string, unknown];
      const r = inject(child, rest, key, payload, join(path, k));
      return { value: { ...obj, [k]: r.value }, path: r.path };
    }
    return { value: { ...obj, [key]: payload }, path: join(path, key) };
  }
  return { value: { [key]: payload }, path: join(path, key) };
}

const stepsArb = fc.array(fc.nat(10), { maxLength: 6 });
/** The injected value is a sentinel string, or an object holding a sentinel under a benign key. */
const payloadArb = fc.oneof(
  fc.constant<unknown>(SENTINEL),
  fc.constant<unknown>({ note: NESTED_SENTINEL }),
);

describe(title, () => {
  it(`${title} (one injected key is found by path and no value is returned)`, () => {
    fc.assert(
      fc.property(treeArb, stepsArb, forbiddenKeyArb, payloadArb, (tree, steps, key, payload) => {
        const { value, path } = inject(tree, steps, key, payload, '');
        const found = findForbiddenKeys(value);
        expect(found).toContain(path);
        expect(found).toHaveLength(1);
        const text = JSON.stringify(found);
        expect(text).not.toContain(SENTINEL);
        expect(text).not.toContain(NESTED_SENTINEL);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (every one of several injected keys is found, objects and arrays, no value returned)`, () => {
    fc.assert(
      fc.property(
        treeArb,
        fc.array(fc.tuple(stepsArb, forbiddenKeyArb, payloadArb), { minLength: 1, maxLength: 5 }),
        (tree, injections) => {
          // Disjoint wrapper slots keep every expected path valid.
          const wrapped: Record<string, unknown> = {};
          const expected: string[] = [];
          injections.forEach(([steps, key, payload], i) => {
            const r = inject(tree, steps, key, payload, `slot${i}`);
            wrapped[`slot${i}`] = r.value;
            expected.push(r.path);
          });
          const found = findForbiddenKeys(wrapped);
          for (const p of expected) expect(found).toContain(p);
          expect(found).toHaveLength(expected.length);
          const text = JSON.stringify(found);
          expect(text).not.toContain(SENTINEL);
          expect(text).not.toContain(NESTED_SENTINEL);
          for (const f of found) expect(typeof f).toBe('string');
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
