import type { Rule, Scope } from 'eslint';

/**
 * Purity guard. The engine does no I/O, reads no clock and draws no unseeded
 * randomness. This rule reports:
 *  - imports of network, file system, database, clock or crypto modules,
 *  - `Date.now`, `new Date()` with no arguments, `Date()` and `Math.random`,
 *  - unresolved references to impure globals (fetch, process, setTimeout,
 *    crypto and so on), also through globalThis, window, self or global.
 */

const BANNED_BUILTINS: ReadonlySet<string> = new Set([
  // file system
  'fs',
  'fs/promises',
  // network
  'net',
  'http',
  'https',
  'http2',
  'dgram',
  'dns',
  'dns/promises',
  'tls',
  'child_process',
  'cluster',
  // clock
  'timers',
  'timers/promises',
  'perf_hooks',
  // crypto
  'crypto',
  // database (the node: prefix is stripped, so this covers node:sqlite and sqlite)
  'sqlite',
  // process and system (node: prefix stripped before the lookup)
  'process',
  'os',
  'worker_threads',
  'vm',
  'async_hooks',
]);

const BANNED_PACKAGES: readonly string[] = [
  // database
  'pg',
  'postgres',
  'mysql',
  'mysql2',
  'better-sqlite3',
  'drizzle-orm',
  '@aws/aurora-dsql-',
  '@aws-sdk/',
  // network
  'axios',
  'node-fetch',
  'undici',
  'ws',
  'got',
  'stripe',
  '@anthropic-ai/',
  // crypto
  'crypto-js',
  'node-forge',
  // clock
  'dayjs',
  'moment',
  'luxon',
  'date-fns',
];

/** Impure globals that need no import. */
const BANNED_GLOBALS: ReadonlySet<string> = new Set([
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'process',
  'performance',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'queueMicrotask',
  'Buffer',
  'require',
  'crypto',
]);

/** Names that refer to the global object. */
const GLOBAL_OBJECTS: ReadonlySet<string> = new Set(['globalThis', 'window', 'self', 'global']);

/** Globals with no legitimate use in engine source. */
const RESTRICTED_GLOBALS: ReadonlySet<string> = new Set([
  ...GLOBAL_OBJECTS,
  'Reflect',
  'eval',
  'Function',
]);

/** Minimal structural view of an AST node, for the helpers below. */
interface N {
  type: string;
  name?: string;
  value?: unknown;
  object?: N;
  property?: N;
  computed?: boolean;
  expression?: N;
  expressions?: N[];
  quasis?: { value: { cooked?: string | null } }[];
  properties?: N[];
  key?: N;
  left?: N;
}

/** The only members that may be destructured out of Date. */
const DATE_ALLOWED_KEYS: ReadonlySet<string> = new Set(['UTC', 'parse']);

/** The property name of a member expression, when it is statically known. */
function propName(node: N): string | undefined {
  const p = node.property;
  if (!p) return undefined;
  if (!node.computed) return p.type === 'Identifier' ? p.name : undefined;
  if (p.type === 'Literal') return typeof p.value === 'string' ? p.value : undefined;
  if (p.type === 'TemplateLiteral' && p.expressions?.length === 0) {
    return p.quasis?.[0]?.value.cooked ?? undefined;
  }
  return undefined;
}

function unwrap(node: N | undefined | null): N | undefined {
  let cur = node ?? undefined;
  while (
    cur &&
    (cur.type === 'ChainExpression' ||
      cur.type === 'TSNonNullExpression' ||
      cur.type === 'TSAsExpression' ||
      cur.type === 'TSSatisfiesExpression' ||
      cur.type === 'TSTypeAssertion')
  ) {
    cur = cur.expression;
  }
  return cur;
}

export function isBannedModule(specifier: string): boolean {
  const name = specifier.startsWith('node:') ? specifier.slice(5) : specifier;
  if (BANNED_BUILTINS.has(name)) return true;
  return BANNED_PACKAGES.some((p) =>
    p.endsWith('/') || p.endsWith('-')
      ? name.startsWith(p)
      : name === p || name.startsWith(`${p}/`),
  );
}

export const noImpureRule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      impureImport:
        'Engine source must stay pure. Importing "{{name}}" (network, file system, database, clock, crypto, process or system) is not allowed.',
      impureCall:
        'Engine source must stay pure. {{what}} is not allowed. Pass time and seeds in as arguments.',
      impureGlobal:
        'Engine source must stay pure. The global "{{name}}" is not allowed. Pass it in as an argument.',
    },
  },
  create(context) {
    /** True when the identifier is not bound by any local declaration. */
    const isGlobalRef = (id: N): boolean => {
      let s: Scope.Scope | null = context.sourceCode.getScope(id as unknown as Rule.Node);
      while (s) {
        const v = s.set.get(id.name ?? '');
        if (v) return s.type === 'global' && v.defs.length === 0;
        s = s.upper;
      }
      return true;
    };
    const isGlobalObject = (raw: N | undefined): boolean => {
      const e = unwrap(raw);
      if (!e) return false;
      if (e.type === 'Identifier') return GLOBAL_OBJECTS.has(e.name ?? '') && isGlobalRef(e);
      if (e.type === 'MemberExpression') {
        return GLOBAL_OBJECTS.has(propName(e) ?? '') && isGlobalObject(e.object);
      }
      return false;
    };
    /** Returns 'Math' or 'Date' when the expression is that unresolved global. */
    const builtinOf = (raw: N | undefined): 'Math' | 'Date' | undefined => {
      const e = unwrap(raw);
      if (!e) return undefined;
      if (e.type === 'Identifier') {
        return (e.name === 'Math' || e.name === 'Date') && isGlobalRef(e) ? e.name : undefined;
      }
      if (e.type === 'MemberExpression') {
        const p = propName(e);
        return (p === 'Math' || p === 'Date') && isGlobalObject(e.object) ? p : undefined;
      }
      return undefined;
    };
    const checkDestructure = (node: Rule.Node, target: N, source: N | null): void => {
      if (target.type !== 'ObjectPattern' && target.type !== 'ArrayPattern') return;
      const base = builtinOf(source ?? undefined);
      if (!base) return;
      const report = (what: string): void => {
        context.report({ node, messageId: 'impureCall', data: { what } });
      };
      // Decision: an array pattern cannot name a member, so destructuring Math or
      // Date that way is suspicious and always flagged.
      if (target.type === 'ArrayPattern') {
        report(`Array destructuring from ${base}`);
        return;
      }
      const isDate = base === 'Date';
      for (const prop of target.properties ?? []) {
        if (prop.type === 'RestElement') {
          report(`Rest destructuring from ${base}`);
          continue;
        }
        const key = prop.key;
        let name: string | undefined;
        if (!prop.computed) {
          name = key?.type === 'Identifier' ? key.name : typeof key?.value === 'string' ? key.value : undefined;
        } else if (key?.type === 'Literal' && typeof key.value === 'string') {
          name = key.value;
        } else if (key?.type === 'TemplateLiteral' && key.expressions?.length === 0) {
          name = key.quasis?.[0]?.value.cooked ?? undefined;
        } else {
          report(`Computed destructuring from ${base}`);
          continue;
        }
        if (!isDate) {
          // Math: only `random` is banned. Other members and nested patterns pass.
          if (name === 'random') report('Destructuring Math.random');
          continue;
        }
        // Date: allowlist. Only UTC and parse may be extracted, with no nested
        // pattern as the value. A default value is looked through to its left side.
        if (name === undefined || !DATE_ALLOWED_KEYS.has(name)) {
          report(`Destructuring Date.${name ?? '(unknown)'}`);
          continue;
        }
        let value = prop.value as N | undefined;
        if (value?.type === 'AssignmentPattern') value = value.left;
        if (value?.type === 'ObjectPattern' || value?.type === 'ArrayPattern') {
          report(`Nested destructuring of Date.${name}`);
        }
      }
    };
    const checkSource = (node: Rule.Node, value: unknown): void => {
      if (typeof value === 'string' && isBannedModule(value)) {
        context.report({ node, messageId: 'impureImport', data: { name: value } });
      }
    };
    return {
      'Program:exit'() {
        const globalScope = context.sourceCode.scopeManager?.globalScope;
        if (!globalScope) return;
        // Lib globals (Reflect, Function and so on) resolve to implicit variables
        // with no definitions, so collect those references as well as `through`.
        const refs = [
          ...globalScope.through,
          ...globalScope.variables.filter((v) => v.defs.length === 0).flatMap((v) => v.references),
        ];
        for (const ref of refs) {
          const name = ref.identifier.name;
          if (BANNED_GLOBALS.has(name) || RESTRICTED_GLOBALS.has(name)) {
            context.report({
              node: ref.identifier as Rule.Node,
              messageId: 'impureGlobal',
              data: { name },
            });
          }
        }
      },
      ImportDeclaration(node) {
        checkSource(node, node.source.value);
      },
      ExportNamedDeclaration(node) {
        if (node.source) checkSource(node, node.source.value);
      },
      ExportAllDeclaration(node) {
        checkSource(node, node.source.value);
      },
      ImportExpression(node) {
        if (node.source.type === 'Literal') checkSource(node, node.source.value);
      },
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type === 'Identifier' &&
          callee.name === 'require' &&
          node.arguments[0]?.type === 'Literal'
        ) {
          checkSource(node, node.arguments[0].value);
        }
        if (callee.type === 'Identifier' && callee.name === 'Date') {
          context.report({ node, messageId: 'impureCall', data: { what: 'Date()' } });
        }
      },
      NewExpression(node) {
        if (
          node.callee.type === 'Identifier' &&
          node.callee.name === 'Date' &&
          node.arguments.length === 0
        ) {
          context.report({ node, messageId: 'impureCall', data: { what: 'new Date()' } });
        }
      },
      MemberExpression(node) {
        const prop = propName(node as unknown as N);
        if (prop === undefined) return;
        const base = builtinOf((node as unknown as N).object);
        if (base === 'Date' && prop === 'now') {
          context.report({ node, messageId: 'impureCall', data: { what: 'Date.now' } });
        }
        if (base === 'Math' && prop === 'random') {
          context.report({ node, messageId: 'impureCall', data: { what: 'Math.random' } });
        }
      },
      VariableDeclarator(node) {
        checkDestructure(node, node.id as unknown as N, node.init as unknown as N | null);
      },
      AssignmentExpression(node) {
        checkDestructure(node, node.left as unknown as N, node.right as unknown as N);
      },
      AssignmentPattern(node) {
        checkDestructure(node, node.left as unknown as N, node.right as unknown as N);
      },
    };
  },
};

/**
 * `Math` members an engine may round differently, so the rating module must not
 * call them. Allowed (never reported): floor, ceil, trunc, min, max, abs, sign,
 * imul and sqrt.
 */
export const INEXACT_MATH_MEMBERS: ReadonlySet<string> = new Set([
  'log',
  'log1p',
  'log2',
  'log10',
  'exp',
  'expm1',
  'pow',
  'cbrt',
  'hypot',
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'atan2',
  'sinh',
  'cosh',
  'tanh',
  'asinh',
  'acosh',
  'atanh',
]);

/**
 * Exact-math guard for the rating module. Reports the inexact `Math` members
 * above, the `**` and `**=` operators, and destructuring of those members.
 */
export const exactMathRule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      inexact:
        'Rating source must use exact arithmetic. {{what}} is not allowed. Use integer arithmetic and plain division.',
    },
  },
  create(context) {
    const isGlobalRef = (id: N): boolean => {
      let s: Scope.Scope | null = context.sourceCode.getScope(id as unknown as Rule.Node);
      while (s) {
        const v = s.set.get(id.name ?? '');
        if (v) return s.type === 'global' && v.defs.length === 0;
        s = s.upper;
      }
      return true;
    };
    const isGlobalObject = (raw: N | undefined): boolean => {
      const e = unwrap(raw);
      if (!e) return false;
      if (e.type === 'Identifier') return GLOBAL_OBJECTS.has(e.name ?? '') && isGlobalRef(e);
      if (e.type === 'MemberExpression') {
        return GLOBAL_OBJECTS.has(propName(e) ?? '') && isGlobalObject(e.object);
      }
      return false;
    };
    const isMath = (raw: N | undefined): boolean => {
      const e = unwrap(raw);
      if (!e) return false;
      if (e.type === 'Identifier') return e.name === 'Math' && isGlobalRef(e);
      if (e.type === 'MemberExpression') return propName(e) === 'Math' && isGlobalObject(e.object);
      return false;
    };
    const report = (node: Rule.Node, what: string): void => {
      context.report({ node, messageId: 'inexact', data: { what } });
    };
    const checkDestructure = (node: Rule.Node, target: N, source: N | null): void => {
      if (target.type !== 'ObjectPattern' || !isMath(source ?? undefined)) return;
      for (const prop of target.properties ?? []) {
        if (prop.type === 'RestElement') {
          report(node, 'Rest destructuring from Math');
          continue;
        }
        const key = prop.key;
        let name: string | undefined;
        if (!prop.computed) {
          name = key?.type === 'Identifier' ? key.name : typeof key?.value === 'string' ? key.value : undefined;
        } else if (key?.type === 'Literal' && typeof key.value === 'string') {
          name = key.value;
        } else if (key?.type === 'TemplateLiteral' && key.expressions?.length === 0) {
          name = key.quasis?.[0]?.value.cooked ?? undefined;
        } else {
          report(node, 'Computed destructuring from Math');
          continue;
        }
        if (name !== undefined && INEXACT_MATH_MEMBERS.has(name)) {
          report(node, `Destructuring Math.${name}`);
        }
      }
    };
    return {
      MemberExpression(node) {
        const prop = propName(node as unknown as N);
        if (prop === undefined || !INEXACT_MATH_MEMBERS.has(prop)) return;
        if (isMath((node as unknown as N).object)) report(node, `Math.${prop}`);
      },
      BinaryExpression(node) {
        if (node.operator === '**') report(node, 'The ** operator');
      },
      AssignmentExpression(node) {
        if (node.operator === '**=') report(node, 'The **= operator');
        checkDestructure(node, node.left as unknown as N, node.right as unknown as N);
      },
      VariableDeclarator(node) {
        checkDestructure(node, node.id as unknown as N, node.init as unknown as N | null);
      },
      AssignmentPattern(node) {
        checkDestructure(node, node.left as unknown as N, node.right as unknown as N);
      },
    };
  },
};

export const purityPlugin = {
  rules: { 'no-impure': noImpureRule, 'exact-math': exactMathRule },
};
