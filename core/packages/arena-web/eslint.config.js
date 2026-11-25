import tsParser from '@typescript-eslint/parser';

export default [
  {
    files: ['src/**/*.ts', 'test/**/*.ts', 'testids.ts'],
    languageOptions: {
      parser: tsParser,
      sourceType: 'module',
    },
  },
];
