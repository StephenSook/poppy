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
 * PLANNED: the practice spec, whose response holds the workflow's output id at reveal.workflowOutputId.
 */
export const KEY_EXCEPTIONS: Readonly<Record<string, readonly string[]>> = {
  PracticeBallotResponse: ['reveal.workflowOutputId'],
};

/**
 * Per-schema allowlists of exact dotted key paths from the response root. A key is allowed
 * only at the path listed, so "ballotToken" at the root does not allow "pair.ballotToken".
 * Every array item level is written as one "[]" marker, for example "items[].id". A schema id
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

export const SCHEMA_ALLOWLISTS: Readonly<Record<string, readonly string[]>> = {
  PairView: PAIR_VIEW_PATHS,
  NextPairResponse: NEXT_PAIR_PAIR_PATHS,
  BallotRecordedResponse: ['requestId', 'recorded'],
  SeatResponse: SEAT_PATHS,
  SeatProgressResponse: SEAT_PATHS,
  RedeemResponse: ['requestId', 'sessionToken', 'expiresAt', 'role'],
  // PLANNED (practice spec): the one schema that may name the workflow's output.
  PracticeBallotResponse: ['requestId', 'recorded', 'reveal', 'reveal.workflowOutputId'],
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

const join = (base: string, key: string): string => (base === '' ? key : `${base}.${key}`);

/** A live path with every array index replaced by the "[]" marker the allowlists use. */
const normalizePath = (path: string): string => path.replace(/\[\d+\]/g, '[]');

/**
 * True when the key matches a forbidden pattern and its exact path is not a documented
 * exception for the schema. The path uses "[]" for array items.
 */
function isForbiddenKey(key: string, path: string, schemaId: string | undefined): boolean {
  if (schemaId !== undefined && KEY_EXCEPTIONS[schemaId]?.includes(path) === true) return false;
  return FORBIDDEN_KEY_PATTERNS.some((p) => p.test(key));
}

/** Walk a JSON Schema, calling visit(key, path) for every property name at every depth. */
interface WalkOptions {
  /** Called once for every schema node, with its path. */
  readonly visitNode?: (node: Json, path: string) => void;
  /** Walk definitions that no node references. Default true. */
  readonly unseenDefs?: boolean;
}

function walkJsonSchema(root: Json, visit: (key: string, path: string) => void, opts: WalkOptions = {}): void {
  const defs = isObject(root['$defs']) ? (root['$defs'] as Json) : {};
  const seenDefs = new Set<string>();

  const walk = (node: unknown, path: string, stack: readonly string[]): void => {
    if (!isObject(node)) return;
    opts.visitNode?.(node, path);
    const ref = node['$ref'];
    if (typeof ref === 'string') {
      const m = /^#\/\$defs\/(.+)$/.exec(ref);
      const name = m?.[1];
      if (name !== undefined && !stack.includes(name)) {
        seenDefs.add(name);
        walk(defs[name], path, [...stack, name]);
      }
    }
    if (isObject(node['properties'])) {
      for (const [key, sub] of Object.entries(node['properties'])) {
        const p = join(path, key);
        visit(key, p);
        walk(sub, p, stack);
      }
    }
    if (isObject(node['patternProperties'])) {
      for (const sub of Object.values(node['patternProperties'])) walk(sub, `${path}{}`, stack);
    }
    if (isObject(node['additionalProperties'])) walk(node['additionalProperties'], `${path}{}`, stack);
    const items = node['items'];
    if (Array.isArray(items)) items.forEach((s) => walk(s, `${path}[]`, stack));
    else walk(items, `${path}[]`, stack);
    if (Array.isArray(node['prefixItems'])) {
      for (const s of node['prefixItems']) walk(s, `${path}[]`, stack);
    }
    for (const kw of ['anyOf', 'oneOf', 'allOf'] as const) {
      const branches = node[kw];
      if (Array.isArray(branches)) for (const b of branches) walk(b, path, stack);
    }
  };

  walk(root, '', []);
  if (opts.unseenDefs === false) return;
  for (const [name, def] of Object.entries(defs)) {
    if (!seenDefs.has(name)) walk(def, `$defs.${name}`, [name]);
  }
}

function schemaKeyPaths(schema: z.ZodType): Array<{ key: string; path: string }> {
  const json = z.toJSONSchema(schema, { io: 'output' }) as Json;
  const found: Array<{ key: string; path: string }> = [];
  walkJsonSchema(json, (key, path) => found.push({ key, path }));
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

  for (const { key, path } of schemaKeyPaths(schema)) {
    if (isForbiddenKey(key, path, schemaId) || (branchConfig === undefined && !allow.includes(path))) offending.add(path);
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
    const list = typeof value === 'string' ? config.branches[value] : undefined;
    if (list === undefined) {
      out.push(`(branch ${String(value)})`);
      continue;
    }
    walkJsonSchema(
      { ...branch, $defs: json['$defs'] },
      (key, path) => {
        if (isForbiddenKey(key, path, schemaId) || !list.includes(path)) out.push(path);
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
    const list = typeof tag === 'string' && Object.hasOwn(branchConfig.branches, tag) ? branchConfig.branches[tag] : undefined;
    if (list === undefined) {
      unknownBranch = true;
      allow = []; // fail closed: nothing is allowed under an unknown branch
    } else {
      allow = list;
    }
  }
  const seen = new WeakSet<object>();

  const walk = (node: unknown, path: string): void => {
    if (!isObject(node) || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      node.forEach((item, i) => walk(item, `${path}[${i}]`));
      return;
    }
    for (const [key, sub] of Object.entries(node)) {
      const p = join(path, key);
      const exact = normalizePath(p);
      // An excepted path must also be in the allowlist; the exception lifts only the pattern check.
      if (isForbiddenKey(key, exact, schemaId) || (allow !== undefined && !allow.includes(exact))) {
        out.push(p);
      }
      walk(sub, p);
    }
  };

  walk(value, '');
  if (unknownBranch && branchConfig !== undefined && !out.includes(branchConfig.discriminator)) {
    out.push(branchConfig.discriminator);
  }
  return out;
}
