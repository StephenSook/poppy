import tsParser from '@typescript-eslint/parser';

export default [
  {
    ignores: ['src/generated/**', 'src/.*/'],
  },
  {
    files: ['src/**/*.ts', 'test/**/*.ts', 'scripts/**/*.ts', 'orval.config.ts'],
    languageOptions: {
      parser: tsParser,
      sourceType: 'module',
    },
  },
];
