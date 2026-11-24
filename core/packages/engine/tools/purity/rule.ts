import type { Rule } from 'eslint';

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
]);

const BANNED_PACKAGES: readonly string[] = [
  // database
  'pg',
  'postgres',
  'mysql',
  'mysql2',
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
        'Engine source must stay pure. Importing "{{name}}" (network, file system, database, clock or crypto) is not allowed.',
      impureCall:
        'Engine source must stay pure. {{what}} is not allowed. Pass time and seeds in as arguments.',
      impureGlobal:
        'Engine source must stay pure. The global "{{name}}" is not allowed. Pass it in as an argument.',
    },
  },
  create(context) {
    const checkSource = (node: Rule.Node, value: unknown): void => {
      if (typeof value === 'string' && isBannedModule(value)) {
        context.report({ node, messageId: 'impureImport', data: { name: value } });
      }
    };
    return {
      'Program:exit'() {
        const globalScope = context.sourceCode.scopeManager?.globalScope;
        if (!globalScope) return;
        for (const ref of globalScope.through) {
          const name = ref.identifier.name;
          if (BANNED_GLOBALS.has(name)) {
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
        if (node.object.type !== 'Identifier') return;
        const prop = node.computed
          ? node.property.type === 'Literal'
            ? String(node.property.value)
            : undefined
          : node.property.type === 'Identifier'
            ? node.property.name
            : undefined;
        if (node.object.name === 'Date' && prop === 'now') {
          context.report({ node, messageId: 'impureCall', data: { what: 'Date.now' } });
        }
        if (node.object.name === 'Math' && prop === 'random') {
          context.report({ node, messageId: 'impureCall', data: { what: 'Math.random' } });
        }
        if (GLOBAL_OBJECTS.has(node.object.name) && prop !== undefined && BANNED_GLOBALS.has(prop)) {
          const scope = context.sourceCode.getScope(node);
          let s: typeof scope | null = scope;
          let shadowed = false;
          while (s) {
            if (s.set.has(node.object.name) && s.type !== 'global') shadowed = true;
            s = s.upper;
          }
          if (!shadowed) {
            context.report({ node, messageId: 'impureGlobal', data: { name: `${node.object.name}.${prop}` } });
          }
        }
      },
    };
  },
};

export const purityPlugin = { rules: { 'no-impure': noImpureRule } };
