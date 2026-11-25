import { defineConfig } from 'orval';
import type { Options } from 'orval';

/** The contract's generated OpenAPI 3.1 document, relative to this package. */
export const CONTRACT_PATH = '../contract/openapi.json';

/** Where the generated client lives, relative to this package. */
export const GENERATED_DIR = 'src/generated';

export interface OrvalConfigPaths {
  /** OpenAPI document. Relative paths resolve against the package folder (the Orval workspace). */
  readonly contract?: string;
  /** Folder that receives hooks.ts and zod.ts. */
  readonly outDir?: string;
}

export interface OrvalProjects {
  readonly hooks: Options;
  readonly zod: Options;
}

/**
 * Two Orval outputs from the one contract. No mock output: mock is false on both. The hooks output calls the network only through the poppyFetch mutator.
 * The zod output holds the Zod schemas.
 */
export function buildOrvalConfig(paths: OrvalConfigPaths = {}): OrvalProjects {
  const contract = paths.contract ?? CONTRACT_PATH;
  const outDir = paths.outDir ?? GENERATED_DIR;
  return {
    hooks: {
      input: { target: contract },
      output: {
        mode: 'single',
        target: `${outDir}/hooks.ts`,
        client: 'react-query',
        httpClient: 'fetch',
        mock: false,
        clean: false,
        override: {
          mutator: {
            path: './src/mutator/fetchMutator.ts',
            name: 'poppyFetch',
          },
        },
      },
    },
    zod: {
      input: { target: contract },
      output: {
        mode: 'single',
        target: `${outDir}/zod.ts`,
        client: 'zod',
        mock: false,
        clean: false,
        override: {
          // One Zod schema per HTTP status, so the problem+json error bodies get schemas too.
          zod: { version: 4, generateEachHttpStatus: true },
        },
      },
    },
  };
}

export default defineConfig({ ...buildOrvalConfig() });
