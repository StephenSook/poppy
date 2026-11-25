import tsParser from '@typescript-eslint/parser';

export default [
  {
    files: ['src/**/*.ts', 'src/**/*.tsx', 'test/**/*.ts', 'test/**/*.tsx', 'arena.config.ts', 'arena-config-plugin.ts', 'vite.config.ts'],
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
