import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const main = readFileSync(fileURLToPath(new URL('../src/main.tsx', import.meta.url)), 'utf8');

describe('writing app entry', () => {
  it('configures the API client from VITE_API_BASE_URL before rendering', () => {
    const boot = main.indexOf('bootArenaClient(import.meta.env.VITE_API_BASE_URL, container)');
    expect(boot).toBeGreaterThan(-1);
    expect(main.indexOf('createRoot(container)')).toBeGreaterThan(boot);
    expect(main).not.toMatch(/https?:\/\//);
  });
});
