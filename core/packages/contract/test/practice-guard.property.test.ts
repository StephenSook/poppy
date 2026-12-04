import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  FORBIDDEN_KEY_PATTERNS,
  KEY_EXCEPTIONS,
  NextPracticePairResponse,
  PracticeBallotResponse,
  RevealResponse,
  SCHEMA_ALLOWLISTS,
  checkSchemaKeys,
  findForbiddenKeys,
} from '../src/index.js';

const NUM_RUNS = 100;
const title = 'Feature: practice, Property 8';
const KEY = 'workflowOutputId';
const SENTINEL = 'SENTINEL_SECRET_VALUE_0xDEADBEEF';

/**
 * Feature: practice, Property 8: workflowOutputId stays forbidden everywhere except its two
 * documented exceptions (PracticeBallotResponse.reveal.workflowOutputId and RevealResponse
 * available:true ballots[].workflowOutputId).
 *
 * **Validates: Requirements 3.7, 5.7, 10.2**
 */

const matchesForbidden = (key: string): boolean => FORBIDDEN_KEY_PATTERNS.some((p) => p.test(key));

const EXCEPTION_SCHEMAS = ['PracticeBallotResponse', 'RevealResponse'] as const;
type ExceptionSchema = (typeof EXCEPTION_SCHEMAS)[number];

const otherSchemaIdArb = fc.constantFrom<string | undefined>(
  undefined,
  'SomeUnlistedSchema',
  ...Object.keys(SCHEMA_ALLOWLISTS).filter((id) => !(EXCEPTION_SCHEMAS as readonly string[]).includes(id)),
);

const benignKeyArb = fc.stringMatching(/^[a-z0-9]{1,8}$/).filter((k) => !matchesForbidden(k));
const idArb = fc.stringMatching(/^[a-z0-9]{1,10}$/);
const leafArb = fc.oneof(fc.string({ maxLength: 10 }), fc.integer(), fc.boolean(), fc.constant(null));

const treeArb = fc
  .letrec<{ tree: unknown }>((tie) => ({
    tree: fc.oneof(
      { depthSize: 'small', maxDepth: 3 },
      leafArb,
      fc.array(tie('tree'), { maxLength: 3 }),
      fc.dictionary(benignKeyArb, tie('tree'), { maxKeys: 3 }),
    ),
  }))
  .tree.map((t) => JSON.parse(JSON.stringify(t)) as unknown);

const rootArb = fc.dictionary(benignKeyArb, treeArb, { maxKeys: 4 });

/** A valid body of each exception schema, holding the key only at its documented path. */
const practiceBallotBodyArb = fc.record({
  requestId: idArb,
  recorded: fc.constant(true),
  reveal: fc.record({ [KEY]: idArb }),
});
const revealBodyArb = fc.record({
  requestId: idArb,
  available: fc.constant(true),
  ballots: fc.array(fc.record({ pairId: idArb, choice: fc.constantFrom('a', 'b', 'tie'), [KEY]: idArb }), {
    minLength: 1,
    maxLength: 4,
  }),
});
const bodyArb = (id: ExceptionSchema): fc.Arbitrary<Record<string, unknown>> =>
  id === 'PracticeBallotResponse' ? practiceBallotBodyArb : revealBodyArb;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const join = (base: string, key: string): string => (base === '' ? key : `${base}.${key}`);

interface Container {
  /** Property and index steps from the root. */
  readonly steps: readonly (string | number)[];
  /** Diagnostic text, as findForbiddenKeys writes it. */
  readonly path: string;
  readonly hasKey: boolean;
}

/** Every plain object in the value, with its path. */
function containers(node: unknown, steps: readonly (string | number)[] = [], path = ''): Container[] {
  if (Array.isArray(node)) return node.flatMap((v, i) => containers(v, [...steps, i], `${path}[${i}]`));
  if (!isObj(node)) return [];
  return [
    { steps, path, hasKey: Object.hasOwn(node, KEY) },
    ...Object.entries(node).flatMap(([k, v]) => containers(v, [...steps, k], join(path, k))),
  ];
}

/** Return a copy of root with `payload` set under `key` at the container reached by `steps`. */
function setAt(root: unknown, steps: readonly (string | number)[], key: string, payload: unknown): unknown {
  const [head, ...rest] = steps;
  if (head === undefined) return { ...(root as Record<string, unknown>), [key]: payload };
  if (Array.isArray(root)) {
    const copy = [...root];
    copy[head as number] = setAt(root[head as number], rest, key, payload);
    return copy;
  }
  const obj = root as Record<string, unknown>;
  return { ...obj, [head]: setAt(obj[head as string], rest, key, payload) };
}

/** Wrap the key in 0..3 benign levels. Returns the payload and the path suffix it adds. */
const wrapArb = fc.array(benignKeyArb, { maxLength: 3 }).map((wrappers) => ({ wrappers }));

/** The chain [w1..wn, KEY] as an outer key, the value nested under it, and the path suffix. */
function buildInjection(wrappers: readonly string[], payload: unknown): { key: string; value: unknown; suffix: string } {
  const chain = [...wrappers, KEY];
  let value: unknown = payload;
  for (let i = chain.length - 1; i >= 1; i -= 1) value = { [chain[i] as string]: value };
  return { key: chain[0] as string, value, suffix: chain.join('.') };
}

describe(title, () => {
  it(`${title} (any other schema id, or none: the key is reported at any injected path, no value returned)`, () => {
    fc.assert(
      fc.property(
        rootArb,
        otherSchemaIdArb,
        wrapArb,
        fc.nat(50),
        (root, schemaId, { wrappers }, pick) => {
          const spots = containers(root);
          const spot = spots[pick % spots.length] as Container;
          const inj = buildInjection(wrappers, SENTINEL);
          const body = setAt(root, spot.steps, inj.key, inj.value);
          const found = findForbiddenKeys(body, schemaId === undefined ? undefined : { schemaId });
          expect(found).toContain(join(spot.path, inj.suffix));
          expect(JSON.stringify(found)).not.toContain(SENTINEL);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (the declared exception path alone is clean, and only with its own schema id)`, () => {
    fc.assert(
      fc.property(fc.constantFrom(...EXCEPTION_SCHEMAS), fc.nat(1000), (schemaId, seed) => {
        const [body] = fc.sample(bodyArb(schemaId), { numRuns: 1, seed });
        expect(findForbiddenKeys(body, { schemaId })).toEqual([]);

        // Without the schema id, or under the other exception schema, the same body is reported.
        const other = EXCEPTION_SCHEMAS.find((s) => s !== schemaId) as ExceptionSchema;
        const expected = KEY_EXCEPTIONS[schemaId] as readonly string[];
        expect(expected).toHaveLength(1);
        expect(findForbiddenKeys(body)).not.toEqual([]);
        expect(findForbiddenKeys(body, { schemaId: other })).not.toEqual([]);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (inside an exception schema the key is still reported anywhere but the declared path)`, () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...EXCEPTION_SCHEMAS).chain((id) => fc.tuple(fc.constant(id), bodyArb(id))),
        wrapArb,
        fc.nat(50),
        ([schemaId, base], { wrappers }, pick) => {
          const spots = containers(base);
          // A container that already holds the key is the declared exception location. Adding a
          // wrapped key there would be a different path, so wrap with at least one level.
          const usable = spots.filter((s) => !s.hasKey || wrappers.length > 0);
          const spot = usable[pick % usable.length] as Container;
          const inj = buildInjection(wrappers, SENTINEL);
          const body = setAt(base, spot.steps, inj.key, inj.value);
          const found = findForbiddenKeys(body, { schemaId });
          const injectedPath = join(spot.path, inj.suffix);
          expect(found).toContain(injectedPath);
          // The declared exception path is never itself among the reported paths.
          const declared = schemaId === 'PracticeBallotResponse' ? 'reveal.workflowOutputId' : /^ballots\[\d+\]\.workflowOutputId$/;
          for (const f of found) {
            if (typeof declared === 'string') expect(f).not.toBe(declared);
            else expect(declared.test(f)).toBe(false);
          }
          expect(JSON.stringify(found)).not.toContain(SENTINEL);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (an unwrapped key added in the wrong place inside an exception schema is reported)`, () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...EXCEPTION_SCHEMAS).chain((id) => fc.tuple(fc.constant(id), bodyArb(id))),
        ([schemaId, base]) => {
          const wrong = { ...base, [KEY]: SENTINEL };
          const found = findForbiddenKeys(wrong, { schemaId });
          expect(found).toContain(KEY);
          // The other exception's location, used in this schema, is not an exception.
          const crossed =
            schemaId === 'PracticeBallotResponse'
              ? { ...base, ballots: [{ [KEY]: SENTINEL }] }
              : { ...base, reveal: { [KEY]: SENTINEL } };
          const crossedPath = schemaId === 'PracticeBallotResponse' ? 'ballots[0].workflowOutputId' : 'reveal.workflowOutputId';
          expect(findForbiddenKeys(crossed, { schemaId })).toContain(crossedPath);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (the three practice schemas pass the schema scan, the key is declared only at the two paths)`, () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          ['NextPracticePairResponse', NextPracticePairResponse] as const,
          ['PracticeBallotResponse', PracticeBallotResponse] as const,
          ['RevealResponse', RevealResponse] as const,
        ),
        ([id, schema]) => {
          expect(checkSchemaKeys(schema, id)).toEqual({ ok: true, offending: [], missingAllowlist: false });
          const declaredAt = Object.entries(KEY_EXCEPTIONS).filter(([, paths]) => paths.some((p) => p.endsWith(KEY)));
          expect(declaredAt.map(([k]) => k).sort()).toEqual(['PracticeBallotResponse', 'RevealResponse']);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
