import { z } from 'zod';

/**
 * The forbidden-key guard. One scanner for schemas (tests) and live JSON values (the API
 * response guard). It reports key paths only, never a value.
 */

/** Keys a blinded-class (voter, judge, guest) response must never hold, at any depth. */
export const FORBIDDEN_KEY_PATTERNS: readonly RegExp[] = [
  /^arm$/i,
  /^side/i,
  /workflow/i,
  /creator/i,
  /baseline/i,
  /model/i,
  /^roundState$/i,
  /^mapping$/i,
  /^seatId$/i,
  /^taskId$/i,
  /^pairWorkflow/i,
  // Tally keys (Requirement 10.8). Exact names only, so leftOutput and rightOutput pass.
  /^(left|right|tie|workflowWins|baselineWins|total|perWorkflow|perTask)$/,
];

/**
 * The single documented exception, keyed by schema id, as exact dotted key paths (array items
 * as "[]"). A forbidden key is excepted only at the path listed, never by its name elsewhere.
 * Two exceptions exist: the practice ballot response holds the workflow's output id at
 * reveal.workflowOutputId, and the reveal response holds it at ballots[].workflowOutputId
 * (the available: true branch only, see BRANCH_ALLOWLISTS).
 */
export const KEY_EXCEPTIONS: Readonly<Record<string, readonly string[]>> = {
  PracticeBallotResponse: ['reveal.workflowOutputId'],
  RevealResponse: ['ballots[].workflowOutputId'],
};

/**
 * Per-schema allowlists of exact dotted key paths from the response root. A key is allowed
 * only at the path listed, so "ballotToken" at the root does not allow "pair.ballotToken".
 * Every array item level is written as one "[]" marker, for example "items[].id". Each declared
 * path is parsed once into segments, and a response path is compared segment by segment, so a
 * property name that itself holds a "." or "[]" never matches a nested path. A schema id
 * with no entry here fails the check. Later route specs add entries as they declare schemas.
 */
const PAIR_VIEW_PATHS = ['pairId', 'leftOutputId', 'rightOutputId', 'leftOutput', 'rightOutput'] as const;
const SEAT_PATHS = ['requestId', 'seat', 'seat.status', 'seat.castCount', 'seat.ballotCount', 'seat.deadlineAt'] as const;
const NEXT_PAIR_PAIR_PATHS = [
  'requestId',
  'status',
  'pair',
  'ballotToken',
  ...PAIR_VIEW_PATHS.map((k) => `pair.${k}`),
] as const;

const REVEAL_TRUE_PATHS = [
  'requestId',
  'available',
  'ballots',
  'ballots[].pairId',
  'ballots[].choice',
  'ballots[].workflowOutputId',
] as const;

export const SCHEMA_ALLOWLISTS: Readonly<Record<string, readonly string[]>> = {
  PairView: PAIR_VIEW_PATHS,
  NextPairResponse: NEXT_PAIR_PAIR_PATHS,
  BallotRecordedResponse: ['requestId', 'recorded'],
  SeatResponse: SEAT_PATHS,
  SeatProgressResponse: SEAT_PATHS,
  RedeemResponse: ['requestId', 'sessionToken', 'expiresAt', 'role'],
  NextPracticePairResponse: ['requestId', 'pair', 'ballotToken', ...PAIR_VIEW_PATHS.map((k) => `pair.${k}`)],
  PracticeBallotResponse: ['requestId', 'recorded', 'reveal', 'reveal.workflowOutputId'],
  RevealResponse: REVEAL_TRUE_PATHS,
};

/**
 * Per-branch allowlists for a discriminated union. The branch is chosen by the value of the
 * root discriminator key. Each list holds the exact key paths the branch may hold.
 * A schema id listed here is checked per branch, never against the flat union list alone.
 */
export interface BranchAllowlist {
  readonly discriminator: string;
  readonly branches: Readonly<Record<string, readonly string[]>>;
}

export const BRANCH_ALLOWLISTS: Readonly<Record<string, BranchAllowlist>> = {
  NextPairResponse: {
    discriminator: 'status',
    branches: {
      pair: NEXT_PAIR_PAIR_PATHS,
      'seat-done': ['requestId', 'status'],
    },
  },
  RevealResponse: {
    discriminator: 'available',
    branches: {
      false: ['requestId', 'available'],
      true: REVEAL_TRUE_PATHS,
    },
  },
};

export interface SchemaKeyReport {
  readonly ok: boolean;
  /** Paths of keys that match a forbidden pattern or are outside the allowlist. */
  readonly offending: readonly string[];
  /** True when the schema id has no allowlist entry, which always fails. */
  readonly missingAllowlist: boolean;
}

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null;

/** Diagnostic text only. Never compared against an allowlist. */
const join = (base: string, key: string): string => (base === '' ? key : `${base}.${key}`);

/**
 * Paths are compared as arrays of segments, never as dotted strings. A key segment is the
 * property name exactly as given, so a name holding ".", "[" or "[]" stays one segment and can
 * never equal a nested declared path. Steps that are not property names are symbols, which no
 * string key can equal: ITEM for an array item, DYNAMIC for a record or catchall value, and
 * UNREACHABLE for a definition that no node references.
 */
const ITEM = Symbol('array item');
const DYNAMIC = Symbol('dynamic key');
const UNREACHABLE = Symbol('unreferenced definition');
type Segment = string | typeof ITEM | typeof DYNAMIC | typeof UNREACHABLE;
type SegmentPath = readonly Segment[];

/**
 * Parse one declared dotted path (from this file's own constants) into segments. Each part is a
 * property name followed by zero or more "[]" markers, for example "items[].id".
 */
function parseDeclaredPath(path: string): SegmentPath {
  const out: Segment[] = [];
  for (const part of path.split('.')) {
    const m = /^(.*?)((?:\[\])*)$/.exec(part);
    const name = m?.[1] ?? part;
    if (name !== '') out.push(name);
    for (let i = 0; i < (m?.[2]?.length ?? 0) / 2; i += 1) out.push(ITEM);
  }
  return out;
}

/** Each declared list is parsed into segments once and reused. */
const parsedLists = new WeakMap<readonly string[], readonly SegmentPath[]>();
function parsedList(list: readonly string[]): readonly SegmentPath[] {
  let parsed = parsedLists.get(list);
  if (parsed === undefined) {
    parsed = list.map(parseDeclaredPath);
    parsedLists.set(list, parsed);
  }
  return parsed;
}

const samePath = (a: SegmentPath, b: SegmentPath): boolean => a.length === b.length && a.every((s, i) => s === b[i]);

/** True when the segment path equals one of the declared paths in the list. */
const listHas = (list: readonly string[], segs: SegmentPath): boolean => parsedList(list).some((p) => samePath(p, segs));

/**
 * True when a live JSON path equals a declared dotted path. The live path is an array of property
 * names (strings, taken as given) and array indexes (numbers, each one array item step).
 */
export function declaredPathMatches(declared: string, path: readonly (string | number)[]): boolean {
  return samePath(parseDeclaredPath(declared), path.map((p) => (typeof p === 'number' ? ITEM : p)));
}

/**
 * True when the key matches a forbidden pattern and its exact segment path is not a documented
 * exception for the schema.
 */
function isForbiddenKey(key: string, segs: SegmentPath, schemaId: string | undefined): boolean {
  const exceptions = schemaId === undefined ? undefined : KEY_EXCEPTIONS[schemaId];
  if (exceptions !== undefined && listHas(exceptions, segs)) return false;
  return FORBIDDEN_KEY_PATTERNS.some((p) => p.test(key));
}

/** Walk a JSON Schema, calling visit(key, path, segs) for every property name at every depth. */
interface WalkOptions {
  /** Called once for every schema node, with its path. */
  readonly visitNode?: (node: Json, path: string) => void;
  /** Walk definitions that no node references. Default true. */
  readonly unseenDefs?: boolean;
}

type Visit = (key: string, path: string, segs: SegmentPath) => void;

function walkJsonSchema(root: Json, visit: Visit, opts: WalkOptions = {}): void {
  const defs = isObject(root['$defs']) ? (root['$defs'] as Json) : {};
  const seenDefs = new Set<string>();

  const walk = (node: unknown, path: string, segs: SegmentPath, stack: readonly string[]): void => {
    if (!isObject(node)) return;
    opts.visitNode?.(node, path);
    const ref = node['$ref'];
    if (typeof ref === 'string') {
      const m = /^#\/\$defs\/(.+)$/.exec(ref);
      const name = m?.[1];
      if (name !== undefined && !stack.includes(name)) {
        seenDefs.add(name);
        walk(defs[name], path, segs, [...stack, name]);
      }
    }
    if (isObject(node['properties'])) {
      for (const [key, sub] of Object.entries(node['properties'])) {
        const p = join(path, key);
        const s = [...segs, key];
        visit(key, p, s);
        walk(sub, p, s, stack);
      }
    }
    if (isObject(node['patternProperties'])) {
      for (const sub of Object.values(node['patternProperties'])) walk(sub, `${path}{}`, [...segs, DYNAMIC], stack);
    }
    if (isObject(node['additionalProperties'])) {
      walk(node['additionalProperties'], `${path}{}`, [...segs, DYNAMIC], stack);
    }
    const items = node['items'];
    if (Array.isArray(items)) items.forEach((s) => walk(s, `${path}[]`, [...segs, ITEM], stack));
    else walk(items, `${path}[]`, [...segs, ITEM], stack);
    if (Array.isArray(node['prefixItems'])) {
      for (const s of node['prefixItems']) walk(s, `${path}[]`, [...segs, ITEM], stack);
    }
    for (const kw of ['anyOf', 'oneOf', 'allOf'] as const) {
      const branches = node[kw];
      if (Array.isArray(branches)) for (const b of branches) walk(b, path, segs, stack);
    }
  };

  walk(root, '', [], []);
  if (opts.unseenDefs === false) return;
  for (const [name, def] of Object.entries(defs)) {
    if (!seenDefs.has(name)) walk(def, `$defs.${name}`, [UNREACHABLE, name], [name]);
  }
}

interface SchemaKeyPath {
  readonly key: string;
  /** Diagnostic text. */
  readonly path: string;
  /** The path compared against allowlists. */
  readonly segs: SegmentPath;
}

function schemaKeyPaths(schema: z.ZodType): SchemaKeyPath[] {
  const json = z.toJSONSchema(schema, { io: 'output' }) as Json;
  const found: SchemaKeyPath[] = [];
  walkJsonSchema(json, (key, path, segs) => found.push({ key, path, segs }));
  return found;
}

/** Every exact key path (array items as "[]") that appears in the schema's output JSON Schema. */
export function collectSchemaPaths(schema: z.ZodType): Set<string> {
  return new Set(schemaKeyPaths(schema).map((e) => e.path));
}

/** Every property name that appears at any depth in the schema's output JSON Schema. */
export function collectSchemaKeys(schema: z.ZodType): Set<string> {
  return new Set(schemaKeyPaths(schema).map((e) => e.key));
}

/**
 * Check a blinded-class schema. Passes only if every key at every depth is in the schema's
 * allowlist and matches none of FORBIDDEN_KEY_PATTERNS (except a documented exception).
 * A schema id with no allowlist entry fails.
 */
export function checkSchemaKeys(schema: z.ZodType, schemaId: string): SchemaKeyReport {
  const allow = SCHEMA_ALLOWLISTS[schemaId];
  if (allow === undefined) return { ok: false, offending: [], missingAllowlist: true };
  const offending = new Set<string>();
  const branchConfig = BRANCH_ALLOWLISTS[schemaId];

  for (const { key, path, segs } of schemaKeyPaths(schema)) {
    if (isForbiddenKey(key, segs, schemaId) || (branchConfig === undefined && !listHas(allow, segs))) offending.add(path);
  }
  for (const path of openKeySetPaths(schema)) offending.add(path);
  if (branchConfig !== undefined) {
    for (const path of branchViolations(schema, schemaId, branchConfig)) offending.add(path);
  }
  const list = [...offending];
  return { ok: list.length === 0, offending: list, missingAllowlist: false };
}

const nodePath = (path: string): string => (path === '' ? '(root)' : path);

/**
 * Paths of every object node whose key set is open or dynamic: a record, a catchall, or an
 * object that does not set additionalProperties to false. Read from the input JSON Schema,
 * where a plain z.object has no additionalProperties and only a strict object has false.
 */
function openKeySetPaths(schema: z.ZodType): string[] {
  let json: Json;
  try {
    json = z.toJSONSchema(schema, { io: 'input' }) as Json;
  } catch {
    return ['(unrepresentable schema)'];
  }
  const out = new Set<string>();
  walkJsonSchema(
    json,
    () => undefined,
    {
      visitNode: (node, path) => {
        const objectLike =
          node['type'] === 'object' || isObject(node['properties']) || isObject(node['patternProperties']);
        if (objectLike && node['additionalProperties'] !== false) out.add(nodePath(path));
      },
    },
  );
  return [...out];
}

/**
 * The allowlist for a discriminator value. String, boolean and number values are looked up by
 * String(value), so branch keys stay strings ('true', 'false'). Anything else has no branch.
 */
function branchList(config: BranchAllowlist, tag: unknown): readonly string[] | undefined {
  if (typeof tag !== 'string' && typeof tag !== 'boolean' && typeof tag !== 'number') return undefined;
  const key = String(tag);
  return Object.hasOwn(config.branches, key) ? config.branches[key] : undefined;
}

/** Check each branch of a discriminated union against its own allowlist. Fails closed. */
function branchViolations(schema: z.ZodType, schemaId: string, config: BranchAllowlist): string[] {
  const json = z.toJSONSchema(schema, { io: 'output' }) as Json;
  let top: Json = json;
  const ref = json['$ref'];
  if (typeof ref === 'string') {
    const name = /^#\/\$defs\/(.+)$/.exec(ref)?.[1];
    const defs = isObject(json['$defs']) ? (json['$defs'] as Json) : {};
    const target = name === undefined ? undefined : defs[name];
    if (!isObject(target)) return ['(root)'];
    top = target;
  }
  const branches = Array.isArray(top['oneOf']) ? top['oneOf'] : Array.isArray(top['anyOf']) ? top['anyOf'] : undefined;
  if (branches === undefined) return ['(root)'];

  const out: string[] = [];
  for (const branch of branches) {
    if (!isObject(branch)) {
      out.push('(branch)');
      continue;
    }
    const props = isObject(branch['properties']) ? (branch['properties'] as Json) : {};
    const disc = props[config.discriminator];
    const value = isObject(disc) ? disc['const'] : undefined;
    const list = branchList(config, value);
    if (list === undefined) {
      out.push(`(branch ${String(value)})`);
      continue;
    }
    walkJsonSchema(
      { ...branch, $defs: json['$defs'] },
      (key, path, segs) => {
        if (isForbiddenKey(key, segs, schemaId) || !listHas(list, segs)) out.push(path);
      },
      { unseenDefs: false },
    );
  }
  return out;
}

/**
 * Scan a live JSON value. Returns the path of every key that matches a forbidden pattern, and,
 * when opts.schemaId has an allowlist, every key outside it. A schema id with branch allowlists
 * uses the list of the branch named by the root discriminator, and an unknown or missing
 * discriminator is reported. Returns paths only, never a value.
 */
export function findForbiddenKeys(value: unknown, opts?: { schemaId?: string }): string[] {
  const schemaId = opts?.schemaId;
  const branchConfig = schemaId === undefined ? undefined : BRANCH_ALLOWLISTS[schemaId];
  let allow: readonly string[] | undefined = schemaId === undefined ? undefined : SCHEMA_ALLOWLISTS[schemaId];
  const out: string[] = [];
  let unknownBranch = false;

  if (branchConfig !== undefined) {
    const tag = isObject(value) && !Array.isArray(value) ? value[branchConfig.discriminator] : undefined;
    const list = branchList(branchConfig, tag);
    if (list === undefined) {
      unknownBranch = true;
      allow = []; // fail closed: nothing is allowed under an unknown branch
    } else {
      allow = list;
    }
  }
  const seen = new WeakSet<object>();

  // `path` is diagnostic text with real indexes; `segs` is what is compared, with ITEM per array step.
  const walk = (node: unknown, path: string, segs: SegmentPath): void => {
    if (!isObject(node) || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      node.forEach((item, i) => walk(item, `${path}[${i}]`, [...segs, ITEM]));
      return;
    }
    for (const [key, sub] of Object.entries(node)) {
      const p = join(path, key);
      const s = [...segs, key];
      // An excepted path must also be in the allowlist; the exception lifts only the pattern check.
      if (isForbiddenKey(key, s, schemaId) || (allow !== undefined && !listHas(allow, s))) {
        out.push(p);
      }
      walk(sub, p, s);
    }
  };

  walk(value, '', []);
  if (unknownBranch && branchConfig !== undefined && !out.includes(branchConfig.discriminator)) {
    out.push(branchConfig.discriminator);
  }
  return out;
}
