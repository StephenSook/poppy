import tsParser from '@typescript-eslint/parser';

const ANTHROPIC = {
  name: '@anthropic-ai/sdk',
  message: '@anthropic-ai/sdk is imported only in src/model-client/anthropic-client.ts.',
};
const S3 = {
  name: '@aws-sdk/client-s3',
  message: '@aws-sdk/client-s3 is imported only in src/output-store/s3-store.ts.',
};
const SSM = {
  name: '@aws-sdk/client-ssm',
  message: '@aws-sdk/client-ssm is imported only in src/db/secrets.ts.',
};
const SERVICES = {
  group: ['**/services/**', '@poppy/api', '@poppy/api/*', '@poppy/worker', '@poppy/worker/*'],
  message: 'The runner imports nothing from core/services/*.',
};

const ALL_PATHS = [ANTHROPIC, S3, SSM];

/** Builds the restriction set for a src file, leaving out the one package it may import. */
function restrictions(allowed) {
  return [
    'error',
    {
      paths: ALL_PATHS.filter((p) => p.name !== allowed),
      patterns: [SERVICES],
    },
  ];
}

const parserOptions = { parser: tsParser, sourceType: 'module' };

export default [
  {
    files: ['src/**/*.ts'],
    languageOptions: parserOptions,
    rules: {
      'no-restricted-imports': restrictions(undefined),
      'no-restricted-properties': [
        'error',
        {
          object: 'process',
          property: 'exit',
          message: 'The CLI sets process.exitCode. It never calls process.exit.',
        },
      ],
    },
  },
  {
    files: ['src/model-client/anthropic-client.ts'],
    languageOptions: parserOptions,
    rules: { 'no-restricted-imports': restrictions('@anthropic-ai/sdk') },
  },
  {
    files: ['src/output-store/s3-store.ts'],
    languageOptions: parserOptions,
    rules: { 'no-restricted-imports': restrictions('@aws-sdk/client-s3') },
  },
  {
    files: ['src/db/secrets.ts'],
    languageOptions: parserOptions,
    rules: { 'no-restricted-imports': restrictions('@aws-sdk/client-ssm') },
  },
  {
    // Tests, including test/hash.pin.test.ts, may import the API sources for comparison.
    files: ['test/**/*.ts'],
    languageOptions: parserOptions,
  },
];
