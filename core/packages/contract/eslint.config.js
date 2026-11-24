import tsParser from '@typescript-eslint/parser';

const engineMessage =
  'The contract imports only @poppy/engine/browser, the browser-safe entry.';

export default [
  {
    files: ['src/**/*.ts', 'problems.ts'],
    languageOptions: { parser: tsParser, sourceType: 'module' },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: '@poppy/engine', message: engineMessage }],
          patterns: [
            { group: ['@poppy/engine/*', '!@poppy/engine/browser'], message: engineMessage },
          ],
        },
      ],
    },
  },
  {
    files: ['scripts/**/*.ts'],
    languageOptions: { parser: tsParser, sourceType: 'module' },
  },
  {
    // Tests may import the type of the server entry (import type only).
    files: ['test/**/*.ts'],
    languageOptions: { parser: tsParser, sourceType: 'module' },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@poppy/engine',
              allowTypeImports: true,
              message: 'Tests may import only types from the server entry.',
            },
          ],
        },
      ],
    },
  },
];
