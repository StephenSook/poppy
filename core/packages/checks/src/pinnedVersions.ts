export interface PinnedRow {
  readonly name: string;
  readonly version: string;
  /** Manifest paths relative to the repo root that own this pin. */
  readonly manifests: readonly string[];
}

const APPS = [`apps/${'design'}-arena/package.json`, `apps/${'writing'}-arena/package.json`] as const;
const UI = 'core/packages/ui/package.json';
const API_CLIENT = 'core/packages/api-client/package.json';
const ARENA_WEB = 'core/packages/arena-web/package.json';

const DOM_TEST_OWNERS = [UI, ARENA_WEB, ...APPS] as const;

export const PINNED_VERSIONS: readonly PinnedRow[] = [
  { name: 'vite', version: '8.3.7', manifests: APPS },
  { name: 'react', version: '19.3.1', manifests: [UI, ARENA_WEB, ...APPS] },
  { name: 'react-dom', version: '19.3.1', manifests: [UI, ARENA_WEB, ...APPS] },
  { name: '@vitejs/plugin-react', version: '6.3.0', manifests: APPS },
  { name: '@tanstack/react-router', version: '1.170.46', manifests: [ARENA_WEB, ...APPS] },
  { name: '@tanstack/react-query', version: '5.107.1', manifests: [API_CLIENT, ARENA_WEB, ...APPS] },
  { name: 'tailwindcss', version: '4.3.5', manifests: [UI] },
  { name: '@tailwindcss/vite', version: '4.3.5', manifests: APPS },
  { name: 'lucide-react', version: '1.71.0', manifests: [UI] },
  { name: '@fontsource/schibsted-grotesk', version: '5.3.0', manifests: [UI] },
  { name: '@fontsource/jetbrains-mono', version: '5.3.0', manifests: [UI] },
  { name: 'orval', version: '8.47.0', manifests: [API_CLIENT] },
  { name: 'zod', version: '4.6.7', manifests: [API_CLIENT] },
  { name: '@radix-ui/react-slot', version: '1.5.0', manifests: [UI] },
  { name: 'class-variance-authority', version: '0.7.1', manifests: [UI] },
  { name: 'clsx', version: '2.1.1', manifests: [UI] },
  { name: 'tailwind-merge', version: '3.7.0', manifests: [UI] },
  { name: '@playwright/test', version: '1.65.0', manifests: APPS },
  { name: '@axe-core/playwright', version: '4.14.0', manifests: APPS },
  { name: 'prettier', version: '3.9.10', manifests: [API_CLIENT] },
  { name: '@testing-library/react', version: '16.3.3', manifests: DOM_TEST_OWNERS },
  { name: 'jsdom', version: '31.0.0', manifests: DOM_TEST_OWNERS },
];

/** Packages that may be declared only in the manifests the table names. */
export const RESTRICTED_PACKAGES: readonly string[] = ['jsdom', '@testing-library/react'];

export type ValidationResult = { ok: true } | { ok: false; message: string };

const EXACT_VERSION = /^\d+\.\d+\.\d+$/;
const RANGE_OPERATOR = /[\^~><*xX]/;

/** Accepts only an exact `MAJOR.MINOR.PATCH` string. The message names the package. */
export function validatePinnedVersion(packageName: string, declared: string): ValidationResult {
  if (RANGE_OPERATOR.test(declared)) {
    return {
      ok: false,
      message: `${packageName}: declared version "${declared}" contains a range operator`,
    };
  }
  if (!EXACT_VERSION.test(declared)) {
    return {
      ok: false,
      message: `${packageName}: declared version "${declared}" is not an exact version`,
    };
  }
  return { ok: true };
}

/** Returns a failure naming package, declared and installed versions, or null when they match. */
export function comparePinnedVersions(
  packageName: string,
  declared: string,
  installed: string,
): string | null {
  if (declared === installed) return null;
  return `${packageName}: declared version "${declared}" does not match installed version "${installed}"`;
}
