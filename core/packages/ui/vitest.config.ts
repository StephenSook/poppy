import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Node by default. Render tests (.tsx) opt in to jsdom with a
    // `// @vitest-environment jsdom` comment on their first line.
    environment: 'node',
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
  },
});
