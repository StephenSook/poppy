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
  {
    // The rating module keeps every gate and serialized value exact: no Math
    // function an engine may round differently, and no ** operator.
    files: ['src/rating/**/*.ts'],
    languageOptions: { parser: tsParser, sourceType: 'module' },
    plugins: { purity: purityPlugin },
    rules: { 'purity/exact-math': 'error' },
  },
  {
    files: ['src/rating/**/*.test.ts'],
    rules: { 'purity/exact-math': 'off' },
  },
  {
    // The timing harness tools are parsed and linted. measure.ts takes its clock as an
    // argument, so it keeps the purity rule on. node.ts and the tests may use node modules.
    files: ['tools/rating-bench/**/*.ts'],
    languageOptions: { parser: tsParser, sourceType: 'module' },
    plugins: { purity: purityPlugin },
  },
  {
    files: ['tools/rating-bench/measure.ts'],
    rules: { 'purity/no-impure': 'error' },
  },
  {
    // The property-guard tool is parsed and linted. scan.ts is pure string functions
    // that read nothing outside their arguments, so it keeps the purity rule on. The
    // test file may read files, so it has no purity rule.
    files: ['tools/property-guard/**/*.ts'],
    languageOptions: { parser: tsParser, sourceType: 'module' },
    plugins: { purity: purityPlugin },
  },
  {
    files: ['tools/property-guard/scan.ts'],
    rules: { 'purity/no-impure': 'error' },
  },
];
