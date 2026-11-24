/**
 * Failing fixtures for the purity rule. They are strings, so they are never
 * compiled or linted as real source. Each one must make the rule fire.
 */
export const IMPURE_FIXTURES: Readonly<Record<string, string>> = {
  'file system import': `import { readFileSync } from 'node:fs';\nexport const a = readFileSync;\n`,
  'bare file system import': `import fs from 'fs/promises';\nexport const a = fs;\n`,
  'network import': `import http from 'node:https';\nexport const a = http;\n`,
  'database import': `import { drizzle } from 'drizzle-orm';\nexport const a = drizzle;\n`,
  'clock import': `import { setTimeout } from 'node:timers/promises';\nexport const a = setTimeout;\n`,
  'crypto import': `import { randomUUID } from 'node:crypto';\nexport const a = randomUUID;\n`,
  'dynamic import': `export const a = () => import('node:fs');\n`,
  'require call': `const fs = require('node:fs');\nexport const a = fs;\n`,
  'Date.now': `export const a = Date.now();\n`,
  'new Date()': `export const a = new Date();\n`,
  'Math.random': `export const a = Math.random();\n`,
  'process.env': `export const a = () => process.env.X;\n`,
  'fetch()': `export const a = () => fetch('https://example.test');\n`,
  'crypto.randomUUID()': `export const a = () => crypto.randomUUID();\n`,
  'crypto.getRandomValues()': `export const a = () => crypto.getRandomValues(new Uint8Array(4));\n`,
  'performance.now()': `export const a = () => performance.now();\n`,
  'setTimeout': `export const a = () => setTimeout(() => undefined, 1);\n`,
  'setInterval': `export const a = () => setInterval(() => undefined, 1);\n`,
  'setImmediate': `export const a = () => setImmediate(() => undefined);\n`,
  'queueMicrotask': `export const a = () => queueMicrotask(() => undefined);\n`,
  'Buffer': `export const a = () => Buffer.from('x');\n`,
  'XMLHttpRequest': `export const a = () => new XMLHttpRequest();\n`,
  'WebSocket': `export const a = () => new WebSocket('wss://example.test');\n`,
  'EventSource': `export const a = () => new EventSource('https://example.test');\n`,
  'globalThis.fetch': `export const a = () => globalThis.fetch('https://example.test');\n`,
  'window.fetch': `export const a = () => window.fetch('https://example.test');\n`,
  'self.setTimeout': `export const a = () => self.setTimeout(() => undefined, 1);\n`,
  'global.process': `export const a = () => global.process;\n`,
  'globalThis computed access': `export const a = () => globalThis['fetch']('https://example.test');\n`,
};

/** Pure code that the rule must accept. */
export const PURE_SOURCE = `
export const a = (ms: number) => new Date(ms).getTime();
export const b = (x: number) => x * 2;
`;

/** A parameter or local that shares a banned global's name is not the global. */
export const PURE_SHADOWING_SOURCE = `
export const a = (process: { env: string }) => process.env;
export const b = (fetch: (x: number) => number) => fetch(1);
export const c = () => {
  const performance = { now: () => 1 };
  return performance.now();
};
`;
