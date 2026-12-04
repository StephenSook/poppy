import { randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { OpenAPIHono } from '@hono/zod-openapi';
import { JUDGE_SECURITY_SCHEME } from '../src/routes/practice.js';
import { VOTER_SECURITY_SCHEME } from '../src/routes/voter.js';
import { registry as shippedRegistry, type ShippedGroup } from '../src/registry.js';

/**
 * OpenAPI generator. Path that runs (verified against @hono/zod-openapi 1.6.3): the shipped
 * route values are registered into OpenAPIHono.openAPIRegistry with registerPath, with no
 * handlers, and the document comes from OpenAPIHono.getOpenAPI31Document. The design's fallback
 * (a bare OpenAPIRegistry with its generator) is NOT used.
 *
 * Output is deterministic: keys sorted at every depth, two-space indent, LF, one trailing
 * newline, no timestamp, no absolute path.
 */

export const OPENAPI_VERSION = '3.1.0';
export const OPENAPI_FILE_URL = new URL('../openapi.json', import.meta.url);

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Recursively sort object keys. Array order is kept. */
export function sortKeys(value: unknown): Json {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    const out: { [key: string]: Json } = {};
    for (const key of Object.keys(value).sort()) {
      const item = (value as Record<string, unknown>)[key];
      if (item !== undefined) out[key] = sortKeys(item);
    }
    return out;
  }
  return value as Json;
}

/** Build the OpenAPI 3.1 document object from the given groups, with no handlers. */
export function buildOpenApiDocument(
  groups: readonly ShippedGroup[] = shippedRegistry.shippedGroups,
): Record<string, unknown> {
  const app = new OpenAPIHono();
  app.openAPIRegistry.registerComponent('securitySchemes', VOTER_SECURITY_SCHEME, {
    type: 'http',
    scheme: 'bearer',
    description: 'Opaque voter session token from POST /v1/invitations/redeem.',
  });
  app.openAPIRegistry.registerComponent('securitySchemes', JUDGE_SECURITY_SCHEME, {
    type: 'http',
    scheme: 'bearer',
    description: 'Opaque judge session token.',
  });
  for (const group of groups) {
    for (const registered of group.routes) {
      try {
        app.openAPIRegistry.registerPath(registered.route as Parameters<typeof app.openAPIRegistry.registerPath>[0]);
      } catch (error) {
        throw new Error(`route ${registered.id}: ${error instanceof Error ? error.message : String(error)}`, {
          cause: error,
        });
      }
    }
  }
  try {
    return app.getOpenAPI31Document({
      openapi: OPENAPI_VERSION,
      info: { title: 'poppy API', version: 'v1' },
    }) as unknown as Record<string, unknown>;
  } catch (error) {
    throw new Error(`document build: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

/** The exact bytes of the committed file. */
export function renderOpenApi(groups: readonly ShippedGroup[] = shippedRegistry.shippedGroups): string {
  return JSON.stringify(sortKeys(buildOpenApiDocument(groups)), null, 2) + '\n';
}

/** A temp path in the target's directory that no other call or process shares. */
export function uniqueTempPath(target: string): string {
  return `${target}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`;
}

/** Windows can refuse a rename for a moment while another process has the target open. */
const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

function renameWithRetry(from: string, to: string): void {
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 20 || code === undefined || !RETRYABLE_RENAME_CODES.has(code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
}

/**
 * Writes `text` to `target` through a temp file of its own: created exclusively (flag 'wx') in the
 * same directory, fully written and closed, then renamed over the target. If the write or the
 * rename fails, the temp file is removed and the target is left as it was. Two runs never share a
 * temp file.
 */
export function writeFileAtomic(target: string, text: string): void {
  const temp = uniqueTempPath(target);
  const fd = openSync(temp, 'wx');
  try {
    try {
      writeFileSync(fd, text, { encoding: 'utf8' });
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameWithRetry(temp, target);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

function main(): void {
  const target = fileURLToPath(OPENAPI_FILE_URL);
  let text: string;
  try {
    text = renderOpenApi();
  } catch (error) {
    // Nothing is written: the committed file stays as it was.
    console.error(`generate-openapi failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
    return;
  }
  try {
    mkdirSync(fileURLToPath(new URL('.', OPENAPI_FILE_URL)), { recursive: true });
    writeFileAtomic(target, text);
  } catch (error) {
    console.error(`generate-openapi failed writing core/packages/contract/openapi.json: ${String(error)}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
