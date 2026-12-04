import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { OutputStore } from './outputs.ts';

/**
 * Everything a handler reaches outside its own arguments. Tests pass their own clock, ids and
 * output store; the server builds the real ones in local.ts and lambda.ts.
 */
export interface Deps {
  /** The database pool. Every query goes through it. */
  readonly pool: pg.Pool;
  /** The server receive time in epoch milliseconds. Read once per request. */
  readonly clock: () => number;
  /** A fresh uuid for a new row. */
  readonly newId: () => string;
  /** A fresh unguessable token: 256 random bits, base64url. */
  readonly newToken: () => string;
  /** A fresh opaque id for a pair or an output: 128 random bits, base64url. */
  readonly newOpaqueId: () => string;
  /** Where stored model outputs are read from. */
  readonly outputs: OutputStore;
  /** How long a voter session lasts after redemption. */
  readonly sessionTtlMs: number;
  /** How long a voter has to finish a seat after claiming it. Never past the round deadline. */
  readonly seatTtlMs: number;
}

export const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const DEFAULT_SEAT_TTL_MS = 24 * 60 * 60 * 1000;

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function defaultIds(): Pick<Deps, 'newId' | 'newToken' | 'newOpaqueId'> {
  return {
    newId: () => randomUUID(),
    newToken: () => randomBytes(32).toString('base64url'),
    newOpaqueId: () => randomBytes(16).toString('base64url'),
  };
}
