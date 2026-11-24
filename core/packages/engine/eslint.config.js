import tsParser from '@typescript-eslint/parser';
import { purityPlugin } from './tools/purity/rule.ts';

export default [
  {
    files: ['src/**/*.ts'],
    languageOptions: { parser: tsParser, sourceType: 'module' },
    plugins: { purity: purityPlugin },
    rules: { 'purity/no-impure': 'error' },
  },
  {
    // Test files read fixtures and golden files (node:fs, node:crypto), compare
    // runtimes (globalThis, Buffer), and probe the clock and Reflect to prove the
    // engine does not use them. Source files above keep the rule on.
    files: ['src/**/*.test.ts'],
    rules: { 'purity/no-impure': 'off' },
  },
];
