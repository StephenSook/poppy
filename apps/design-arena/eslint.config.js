import tsParser from '@typescript-eslint/parser';

export default [
  {
    files: ['src/**/*.ts', 'src/**/*.tsx', 'test/**/*.ts', 'test/**/*.tsx', 'e2e/**/*.ts', 'arena.config.ts', 'vite.config.ts', 'playwright.config.ts'],
    languageOptions: {
      parser: tsParser,
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/writing-arena', '**/writing-arena/**'],
              message: 'An app must not import from the other app folder.',
            },
          ],
        },
      ],
    },
  },
];
