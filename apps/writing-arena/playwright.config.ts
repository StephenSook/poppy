import { defineConfig } from '@playwright/test';

// The base URL comes only from E2E_BASE_URL. The test:e2e script refuses to start without it.
// Traces, screenshots and videos stay off so a judge link can never land in a stored artifact.
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
});
