import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  BallotRecordedResponse,
  FORBIDDEN_KEY_PATTERNS,
  KEY_EXCEPTIONS,
  NextPairResponse,
  PROBLEM_NAMES,
  PairViewSchema,
  RedeemResponse,
  SCHEMA_ALLOWLISTS,
  SeatProgressResponse,
  SeatResponse,
  checkSchemaKeys,
  collectSchemaKeys,
  collectSchemaPaths,
  findForbiddenKeys,
  problemSchema,
} from '../src/index.js';

const NUM_RUNS = 100;
const title = 'Feature: api-contract, Property 2: No blinded-class schema holds a forbidden key';

/**
 * Feature: api-contract, Property 2: No blinded-class schema holds a forbidden key
 *
 * **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.11**
 */

const matchesForbidden = (key: string): boolean => FORBIDDEN_KEY_PATTERNS.some((p) => p.test(key));

/** Every shipped voter schema, by the id its allowlist uses. No judge or guest schema ships yet. */
const VOTER_SCHEMAS: ReadonlyArray<readonly [string, z.ZodType]> = [
  ['PairView', PairViewSchema],
  ['NextPairResponse', NextPairResponse],
  ['BallotRecordedResponse', BallotRecordedResponse],
  ['SeatResponse', SeatResponse],
  ['SeatProgressResponse', SeatProgressResponse],
  ['RedeemResponse', RedeemResponse],
];

/** PLANNED: PracticeBallotResponse is tested through a synthetic schema with that id. */
const SYNTHETIC_PRACTICE = z.strictObject({
  requestId: z.string(),
  recorded: z.boolean(),
  reveal: z.strictObject({ workflowOutputId: z.string() }),
});

describe(title, () => {
  it(`${title} (each shipped voter schema's keys are inside its allowlist and match no pattern)`, () => {
    fc.assert(
      fc.property(fc.constantFrom(...VOTER_SCHEMAS), ([id, schema]) => {
        const allow = SCHEMA_ALLOWLISTS[id];
        expect(allow, id).toBeDefined();
        for (const path of collectSchemaPaths(schema)) {
          expect(allow?.includes(path), `${id}.${path} outside allowlist`).toBe(true);
        }
        const keys = collectSchemaKeys(schema);
        for (const key of keys) {
          expect(matchesForbidden(key), `${id}.${key} is forbidden`).toBe(false);
          expect(key, id).not.toBe('workflowOutputId');
        }
        expect(checkSchemaKeys(schema, id).ok).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (each problem schema's keys match no pattern)`, () => {
    fc.assert(
      fc.property(fc.constantFrom(...PROBLEM_NAMES), (name) => {
        for (const key of collectSchemaKeys(problemSchema(name))) {
          expect(matchesForbidden(key), `${name}.${key} is forbidden`).toBe(false);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (only PracticeBallotResponse may hold workflowOutputId)`, () => {
    expect(KEY_EXCEPTIONS).toEqual({
      PracticeBallotResponse: ['reveal.workflowOutputId'],
      RevealResponse: ['ballots[].workflowOutputId'],
    });
    expect(checkSchemaKeys(SYNTHETIC_PRACTICE, 'PracticeBallotResponse').ok).toBe(true);
    for (const [id, allow] of Object.entries(SCHEMA_ALLOWLISTS)) {
      if (!Object.hasOwn(KEY_EXCEPTIONS, id)) {
        expect(
          allow.filter((p) => p.split('.').pop() === 'workflowOutputId'),
          id,
        ).toEqual([]);
      }
    }
    fc.assert(
      fc.property(
        fc.constantFrom(...Object.keys(SCHEMA_ALLOWLISTS).filter((id) => !Object.hasOwn(KEY_EXCEPTIONS, id))),
        (id) => {
          const report = checkSchemaKeys(SYNTHETIC_PRACTICE, id);
          expect(report.ok).toBe(false);
          expect(report.offending).toContain('reveal.workflowOutputId');
          expect(findForbiddenKeys({ a: { workflowOutputId: 'x' } }, { schemaId: id })).toContain(
            'a.workflowOutputId',
          );
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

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
  const treeArb = fc.letrec<{ tree: unknown }>((tie) => ({
    tree: fc.oneof(
      { depthSize: 'small', maxDepth: 4 },
      leafArb,
      fc.array(tie('tree'), { maxLength: 3 }),
      fc.dictionary(benignKeyArb, tie('tree'), { maxKeys: 3 }),
    ),
  })).tree.map((t) => JSON.parse(JSON.stringify(t)) as unknown);

  const isContainer = (v: unknown): v is object => typeof v === 'object' && v !== null;
  const join = (base: string, key: string): string => (base === '' ? key : `${base}.${key}`);

  /** Put `key` into the tree at a depth chosen by `steps`. Returns the new tree and the expected path. */
  function inject(node: unknown, steps: readonly number[], key: string, path: string): { value: unknown; path: string } {
    const [step, ...rest] = steps;
    if (Array.isArray(node)) {
      const candidates = node.map((v, i) => [v, i] as const).filter(([v]) => isContainer(v));
      if (step !== undefined && candidates.length > 0) {
        const [child, idx] = candidates[step % candidates.length] as readonly [unknown, number];
        const r = inject(child, rest, key, `${path}[${idx}]`);
        const copy = [...node];
        copy[idx] = r.value;
        return { value: copy, path: r.path };
      }
      return { value: [...node, { [key]: 1 }], path: join(`${path}[${node.length}]`, key) };
    }
    if (isContainer(node)) {
      const obj = node as Record<string, unknown>;
      const candidates = Object.entries(obj).filter(([, v]) => isContainer(v));
      if (step !== undefined && candidates.length > 0) {
        const [k, child] = candidates[step % candidates.length] as readonly [string, unknown];
        const r = inject(child, rest, key, join(path, k));
        return { value: { ...obj, [k]: r.value }, path: r.path };
      }
      return { value: { ...obj, [key]: 1 }, path: join(path, key) };
    }
    return { value: { [key]: node }, path: join(path, key) };
  }

  const stepsArb = fc.array(fc.nat(10), { maxLength: 6 });

  it(`${title} (findForbiddenKeys finds a forbidden key injected at any depth)`, () => {
    fc.assert(
      fc.property(treeArb, stepsArb, forbiddenKeyArb, (tree, steps, key) => {
        const { value, path } = inject(tree, steps, key, '');
        expect(findForbiddenKeys(value)).toContain(path);
        const practice = findForbiddenKeys(value, { schemaId: 'PracticeBallotResponse' });
        // The exception holds only at its exact path. Anywhere else the key is reported.
        const excepted = path.replace(/\[\d+\]/g, '[]') === 'reveal.workflowOutputId';
        if (key === 'workflowOutputId' && excepted) expect(practice).not.toContain(path);
        else expect(practice).toContain(path);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (for PracticeBallotResponse, workflowOutputId is reported at every path but the excepted one)`, () => {
    fc.assert(
      fc.property(treeArb, stepsArb, (tree, steps) => {
        // A valid practice body, plus a workflowOutputId injected under a sibling slot.
        const r = inject(tree, steps, 'workflowOutputId', 'extra');
        const body = { requestId: 'r', recorded: true, reveal: { workflowOutputId: 'o' }, extra: r.value };
        const found = findForbiddenKeys(body, { schemaId: 'PracticeBallotResponse' });
        expect(found).toContain(r.path);
        expect(found).not.toContain('reveal.workflowOutputId');
        expect(findForbiddenKeys({ requestId: 'r', recorded: true, reveal: { workflowOutputId: 'o' } }, {
          schemaId: 'PracticeBallotResponse',
        })).toEqual([]);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (findForbiddenKeys finds each of several injected keys and nothing else)`, () => {
    fc.assert(
      fc.property(
        treeArb,
        fc.array(fc.tuple(stepsArb, forbiddenKeyArb), { minLength: 2, maxLength: 4 }),
        (tree, injections) => {
          // Inject into disjoint wrapper slots so every expected path stays valid.
          const wrapped: Record<string, unknown> = {};
          const expected: string[] = [];
          injections.forEach(([steps, key], i) => {
            const r = inject(tree, steps, key, `slot${i}`);
            wrapped[`slot${i}`] = r.value;
            expected.push(r.path);
          });
          const found = findForbiddenKeys(wrapped);
          for (const p of expected) expect(found).toContain(p);
          expect(found).toHaveLength(expected.length);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (a tree with only benign keys has no finding)`, () => {
    fc.assert(
      fc.property(treeArb, (tree) => {
        expect(findForbiddenKeys(tree)).toEqual([]);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (a schema with an injected forbidden key fails the schema check)`, () => {
    fc.assert(
      fc.property(
        forbiddenKeyArb.filter((k) => k !== 'workflowOutputId'),
        fc.boolean(),
        (key, nested) => {
          const shape = nested ? { inner: z.strictObject({ [key]: z.string() }) } : { [key]: z.string() };
          const schema = z.strictObject({ requestId: z.string(), recorded: z.boolean(), ...shape });
          const report = checkSchemaKeys(schema, 'BallotRecordedResponse');
          expect(report.ok).toBe(false);
          expect(report.offending).toContain(nested ? `inner.${key}` : key);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
