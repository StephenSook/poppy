import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { allowlistStatus } from '../localhostAllowlist.js';
import { scanForLocalhost } from '../scanLocalhost.js';

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile()) yield full;
  }
}

interface Result {
  findings: string[];
  errors: string[];
}

// Scans every file under apps/*/dist. Fails when no dist folder exists, so it can
// never pass on an empty scan.
function run(root: string): Result {
  const appsDir = resolve(root, 'apps');
  const distDirs = existsSync(appsDir)
    ? readdirSync(appsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => resolve(appsDir, entry.name, 'dist'))
        .filter((dir) => existsSync(dir))
    : [];
  if (distDirs.length === 0) {
    return { findings: [], errors: ['no apps/*/dist folder found: run the build first'] };
  }
  const findings: string[] = [];
  const errors: string[] = [];
  let scanned = 0;
  for (const dist of distDirs) {
    // Allowlist entries apply only when the app has the exact listed package versions installed.
    const statuses = allowlistStatus(dirname(dist));
    const snippets = statuses.filter((s) => s.active).map((s) => s.entry.snippet);
    for (const file of walk(dist)) {
      scanned += 1;
      const rel = relative(root, file).split('\\').join('/');
      const text = readFileSync(file, 'utf8');
      const hits = scanForLocalhost(rel, text, snippets);
      if (hits.length > 0) {
        const values = [...new Set(hits.map((hit) => hit.value.toLowerCase()))].join(', ');
        findings.push(`${rel}: ${String(hits.length)} occurrence(s) of ${values}`);
        for (const status of statuses) {
          if (!status.active && text.includes(status.entry.snippet)) {
            findings.push(`  allowlist entry for ${status.entry.package} is inactive: ${status.problem ?? ''}`);
          }
        }
      }
    }
  }
  if (scanned === 0) errors.push('dist folders contain no files: nothing was scanned');
  return { findings, errors };
}

const root = process.argv[2] ?? resolve(import.meta.dirname, '..', '..', '..', '..', '..');
const { findings, errors } = run(root);
for (const message of [...errors, ...findings]) console.error(message);
if (findings.length > 0 || errors.length > 0) process.exit(1);
console.log('check:no-localhost ok');
