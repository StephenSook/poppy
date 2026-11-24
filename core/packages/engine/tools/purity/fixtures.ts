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
  'sqlite import': `import { DatabaseSync } from 'node:sqlite';`,
  'process import and hrtime': `import process from 'node:process'; process.hrtime.bigint();`,
  'os import': `import os from 'node:os';`,
  'Date() without new': `Date();`,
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
  'globalThis.Date.now': `export const a = () => globalThis.Date.now();\n`,
  'destructured Math.random': `export const a = () => { const { random } = Math; return random(); };\n`,
  'destructured Date.now': `export const a = () => { const { now } = Date; return now(); };\n`,
  'renamed destructured Math.random': `export const a = () => { let { random: r } = Math; return r(); };\n`,
  'assignment destructured Date.now': `let now: () => number;\nexport const a = () => { ({ now } = Date); return now(); };\n`,
  'destructuring default from Math': `export const a = ({ random } = Math) => random();\n`,
  'rest destructured Math': `const { ...m } = Math;\nexport const a = m;\n`,
  'rest destructured Date': `const { ...d } = Date;\nexport const a = d;\n`,
  'computed variable key from Math': `const k = 'random';\nconst { [k]: r } = Math;\nexport const a = r;\n`,
  'computed string key random from Math': `const { ['random']: r } = Math;\nexport const a = r;\n`,
  'mixed pattern with random': `const { random: r, floor } = Math;\nexport const a = [r, floor];\n`,
  'array destructured Math': `const [x] = Math as unknown as number[];\nexport const a = x;\n`,
  'Date prototype constructor clock': `const { prototype: { constructor: Clock } } = Date; export const stamp = () => new (Clock as DateConstructor)().getTime();\n`,
  'Date prototype key': `const { prototype } = Date;\nexport const a = prototype;\n`,
  'Date constructor key': `const { constructor: C } = Date;\nexport const a = C;\n`,
  'Date nested pattern under UTC': `const { UTC: { length } } = Date;\nexport const a = length;\n`,
  'Date computed string prototype key': `const { ['prototype']: p } = Date;\nexport const a = p;\n`,
  'Reflect.get(globalThis)': `export const a = () => Reflect.get(globalThis, 'fetch');\n`,
  'Math computed random': `export const a = () => Math['random']();\n`,
  'Date computed now': `export const a = () => Date['now']();\n`,
  'Math template random': 'export const a = () => Math[`random`]();\n',
  'optional chained Math.random': `export const a = () => Math?.random();\n`,
  'globalThis.Math.random': `export const a = () => globalThis.Math.random();\n`,
  'window.Date.now': `export const a = () => window.Date.now();\n`,
  'globalThis computed Date now': `export const a = () => globalThis['Date']['now']();\n`,
  'eval': `export const a = () => eval('1');\n`,
  'new Function': `export const a = () => new Function('return 1');\n`,
  'bare globalThis': `export const a = () => globalThis;\n`,
};

/** Destructuring pure members of Math or Date is allowed. */
export const PURE_DESTRUCTURING_SOURCES: Readonly<Record<string, string>> = {
  'floor from Math': `const { floor } = Math; export const f = (n: number) => floor(n);`,
  'max and PI from Math': `const { max, PI } = Math; export const f = (n: number) => max(n, PI);`,
  'UTC from Date': `const { UTC } = Date; export const f = (n: number) => UTC(n);`,
  'parse from Date': `const { parse } = Date; export const f = (s: string) => parse(s);`,
  'renamed UTC and parse from Date': `const { UTC: u, parse: p } = Date; export const f = (n: number) => [u(n), p('x')];`,
  'computed string key UTC from Date': `const { ['UTC']: u } = Date; export const f = (n: number) => u(n);`,
  'UTC with default from Date': `const { UTC = Date.UTC } = Date; export const f = (n: number) => UTC(n);`,
  'computed string key floor': `const { ['floor']: f } = Math; export const g = (n: number) => f(n);`,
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

/** Parameters and locals named like restricted globals are not the globals. */
export const PURE_RESTRICTED_SHADOWING_SOURCE = `
export const a = (Reflect: { get: (k: string) => number }) => Reflect.get('x');
export const b = (globalThis: { v: number }) => globalThis.v;
export const c = (Math: { random: () => number }) => Math.random();
export const d = () => {
  const Math = { random: () => 4, floor: 1 };
  const { random } = Math;
  return random();
};
export const e = (Date: { now: () => number }) => Date.now();
`;

/** Names of the `Math` members that purity/exact-math bans. */
export const EXACT_MATH_BANNED_MEMBERS: readonly string[] = [
  'log', 'log1p', 'log2', 'log10', 'exp', 'expm1', 'pow', 'cbrt', 'hypot',
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2',
  'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh',
];

/**
 * Failing fixtures for purity/exact-math. All are SYNTHETIC strings, never
 * compiled. One per banned member, one per operator, plus destructuring forms.
 */
export const EXACT_MATH_FIXTURES: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    EXACT_MATH_BANNED_MEMBERS.map((m) => [
      `Math.${m}`,
      `export const a = (x: number) => Math.${m}(x, 2);\n`,
    ]),
  ),
  'exponent operator': `export const a = (x: number) => x ** 2;\n`,
  'exponent assignment operator': `export const a = (x: number) => { let y = x; y **= 2; return y; };\n`,
  'destructured Math.log': `const { log } = Math;\nexport const a = log;\n`,
  'renamed destructured Math.exp': `const { exp: e } = Math;\nexport const a = e;\n`,
  'assignment destructured Math.pow': `let pow: (a: number, b: number) => number;\n({ pow } = Math);\nexport const a = pow;\n`,
  'computed string destructured Math.sin': `const { ['sin']: s } = Math;\nexport const a = s;\n`,
  'destructured Math.atan2 in parameter default': `export const a = ({ atan2 } = Math) => atan2;\n`,
  'computed string access Math.cbrt': `export const a = (x: number) => Math['cbrt'](x);\n`,
  'globalThis.Math.hypot': `export const a = (x: number) => globalThis.Math.hypot(x, 1);\n`,
};

/** SYNTHETIC. Uses only allowed members and plain arithmetic, so the rule must stay silent. */
export const EXACT_MATH_ALLOWED_SOURCE = `
const { floor, ceil } = Math;
export const a = (x: number, y: number) =>
  [
    floor(x), ceil(y), Math.trunc(x), Math.min(x, y), Math.max(x, y),
    Math.abs(x), Math.sign(y), Math.imul(x, y), Math.sqrt(x), x * y, x / y, x % y,
  ];
export const shadowed = (Math: { log: (n: number) => number }) => Math.log(1);
`;
