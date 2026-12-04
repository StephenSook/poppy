import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const pkgPath = fileURLToPath(new URL('../package.json', import.meta.url));
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
  scripts: Record<string, string>;
  devDependencies: Record<string, string>;
};

// Run only the guard half of the script, the part before "&& playwright test".
// Playwright and any browser are never reached.
const guard = pkg.scripts['test:e2e']?.split('&& playwright test')[0]?.trim() ?? '';

function runGuard(value: string | undefined) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env['E2E_BASE_URL'];
  if (value !== undefined) env['E2E_BASE_URL'] = value;
  return spawnSync(guard, { shell: true, env, encoding: 'utf8' });
}

describe('test:e2e guard', () => {
  it('is wired as guard then playwright, with no pipe, and the default test does not run e2e', () => {
    const script = pkg.scripts['test:e2e'] ?? '';
    expect(script).toContain('&& playwright test');
    expect(script).not.toMatch(/(^|[^|])\|([^|]|$)/);
    expect(pkg.scripts['test']).toBe('vitest run');
  });

  it('pins the two e2e dev dependencies exactly', () => {
    expect(pkg.devDependencies['@playwright/test']).toBe('1.65.0');
    expect(pkg.devDependencies['@axe-core/playwright']).toBe('4.14.0');
  });

  it('exits non-zero when E2E_BASE_URL is unset', () => {
    const result = runGuard(undefined);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('E2E_BASE_URL');
  });

  it('exits non-zero when E2E_BASE_URL is empty', () => {
    const result = runGuard('');
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('E2E_BASE_URL');
  });
});
