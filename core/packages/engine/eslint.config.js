import tsParser from '@typescript-eslint/parser';
import { purityPlugin } from './tools/purity/rule.ts';

export default [
  {
    files: ['src/**/*.ts'],
    ignores: ['src/**/*.test.ts'],
    languageOptions: { parser: tsParser, sourceType: 'module' },
    plugins: { purity: purityPlugin },
    rules: { 'purity/no-impure': 'error' },
  },
];
