import { defineConfig } from 'vitest/config';

// The API tests run against a real database over the network; one voter loop makes many round trips.
export default defineConfig({
  test: {
    testTimeout: 120_000,
    hookTimeout: 60_000,
  },
});
