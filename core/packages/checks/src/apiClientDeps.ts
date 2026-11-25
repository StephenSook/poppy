import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

export const CONTRACT_PACKAGE = '@poppy/contract';

const FORBIDDEN_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const;

// Matches a static import, export-from, dynamic import or require of the contract package
// or one of its subpaths. Comments that only mention the name do not match.
const IMPORT_PATTERN = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"])@poppy\/contract(?:\/[^'"]*)?\1/;

export interface ManifestFinding {
  field: string;
  message: string;
}

export interface ImportFinding {
  file: string;
  line: number;
  message: string;
}

/** Returns one finding per forbidden manifest field that lists the contract package. */
export function checkManifest(manifestText: string): ManifestFinding[] {
  const manifest = JSON.parse(manifestText) as Record<string, unknown>;
  const findings: ManifestFinding[] = [];
  for (const field of FORBIDDEN_FIELDS) {
    const table = manifest[field];
    if (typeof table === 'object' && table !== null && CONTRACT_PACKAGE in table) {
      findings.push({
        field,
        message: `package.json: ${CONTRACT_PACKAGE} must not be listed in ${field}`,
      });
    }
  }
  return findings;
}

/** Returns one finding per line that imports the contract package. */
export function findContractImports(file: string, text: string): ImportFinding[] {
  const findings: ImportFinding[] = [];
  text.split(/\r\n|\r|\n/).forEach((lineText, index) => {
    if (IMPORT_PATTERN.test(lineText)) {
      findings.push({
        file,
        line: index + 1,
        message: `${file}:${index + 1}: imports ${CONTRACT_PACKAGE}`,
      });
    }
  });
  return findings;
}

const SOURCE_EXTENSIONS = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

function* walkSources(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) yield* walkSources(full);
    else if (entry.isFile() && SOURCE_EXTENSIONS.test(entry.name)) yield full;
  }
}

/** Checks the api-client manifest and every source file under its src folder. */
export function checkApiClientDeps(root: string): string[] {
  const pkgDir = resolve(root, 'core', 'packages', 'api-client');
  const manifestPath = resolve(pkgDir, 'package.json');
  if (!existsSync(manifestPath)) {
    return [`${relative(root, manifestPath).split('\\').join('/')}: file not found`];
  }
  const failures = checkManifest(readFileSync(manifestPath, 'utf8')).map(
    (finding) => `core/packages/api-client/${finding.message} (field ${finding.field})`,
  );
  const srcDir = resolve(pkgDir, 'src');
  if (existsSync(srcDir)) {
    for (const file of walkSources(srcDir)) {
      const rel = relative(root, file).split('\\').join('/');
      for (const finding of findContractImports(rel, readFileSync(file, 'utf8'))) {
        failures.push(finding.message);
      }
    }
  }
  return failures;
}
