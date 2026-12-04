// Deploys every built app (apps/<name>/dist) to its own Vercel project, poppy-<name>, and
// forwards /v1/* to the API, so the browser calls the API on the site's own origin.
// No app is named here: every built folder under apps/ becomes a site.
//
// Usage: node core/infra/scripts/deploy-sites.mjs <api-domain> [--prod]
//   <api-domain> is the stack output ApiDomain, for example abc123.execute-api.us-east-1.amazonaws.com
// Needs `vercel login` first. Each site is linked to its own project by name before deploying,
// and the link is checked, so one app can never deploy over another project.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..');
const appsDir = join(repoRoot, 'apps');

const [apiDomain, ...flags] = process.argv.slice(2);
if (!apiDomain || !/^[a-z0-9]+\.execute-api\.[a-z0-9-]+\.amazonaws\.com$/.test(apiDomain)) {
  console.error('Usage: node core/infra/scripts/deploy-sites.mjs <api-domain> [--prod]');
  process.exit(2);
}
const prod = flags.includes('--prod');

function vercel(args, cwd) {
  // shell is needed on Windows, where the CLI is vercel.cmd. Every argument here is ours.
  return execFileSync('vercel', args, { cwd, encoding: 'utf8', shell: process.platform === 'win32' }).trim();
}

const config = {
  $schema: 'https://openapi.vercel.sh/vercel.json',
  rewrites: [
    { source: '/v1/:path*', destination: `https://${apiDomain}/v1/:path*` },
    // Single-page app routing. Files that exist are served first, so assets are unaffected.
    { source: '/(.*)', destination: '/index.html' },
  ],
  headers: [
    {
      source: '/(.*)',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'X-Frame-Options', value: 'DENY' },
      ],
    },
  ],
};

const apps = existsSync(appsDir)
  ? readdirSync(appsDir).filter((name) => existsSync(join(appsDir, name, 'dist', 'index.html'))).sort()
  : [];
if (apps.length === 0) {
  console.error('No built app found under apps/*/dist. Build first: pnpm exec turbo run build');
  process.exit(1);
}

for (const name of apps) {
  const project = `poppy-${name}`;
  const dir = mkdtempSync(join(tmpdir(), `${project}-`));
  cpSync(join(appsDir, name, 'dist'), dir, { recursive: true });
  writeFileSync(join(dir, 'vercel.json'), `${JSON.stringify(config, null, 2)}\n`);

  vercel(['link', '--yes', '--project', project], dir);
  const linked = JSON.parse(readFileSync(join(dir, '.vercel', 'project.json'), 'utf8'));
  if (linked.projectName !== project) {
    console.error(`Refusing to deploy: ${dir} is linked to ${String(linked.projectName)}, not ${project}.`);
    process.exit(1);
  }
  const url = vercel(['deploy', '--yes', ...(prod ? ['--prod'] : [])], dir);
  console.log(`${name}: ${url}`);
}
