export type OutputKind = 'html' | 'text';

export interface ArenaConfig {
  readonly heading: string;
  readonly statusLine: string;
  readonly outputKind: OutputKind;
  /** Which arenas this app shows on Home. Absent means no filtering by kind is configured. */
  readonly arenaKind?: string;
}

export type ArenaConfigField = 'heading' | 'statusLine' | 'outputKind' | 'arenaKind';

export const HEADING_MAX_LENGTH = 80;
export const STATUS_LINE_MAX_LENGTH = 160;

export class ArenaConfigError extends Error {
  readonly field: ArenaConfigField;

  constructor(field: ArenaConfigField, reason: string) {
    super(`Arena config field "${field}" ${reason}`);
    this.name = 'ArenaConfigError';
    this.field = field;
  }
}

function checkField(field: ArenaConfigField, value: unknown, max: number): void {
  if (typeof value !== 'string') {
    throw new ArenaConfigError(field, 'is missing');
  }
  if (value.trim().length === 0) {
    throw new ArenaConfigError(field, 'is empty');
  }
  if (value.length > max) {
    throw new ArenaConfigError(field, `is longer than ${String(max)} characters`);
  }
}

/** Throws ArenaConfigError naming the first invalid field; returns nothing when valid. */
export function validateArenaConfig(config: ArenaConfig): void {
  const record = config as unknown as Record<string, unknown> | null | undefined;
  checkField('heading', record?.['heading'], HEADING_MAX_LENGTH);
  checkField('statusLine', record?.['statusLine'], STATUS_LINE_MAX_LENGTH);
  const kind = record?.['outputKind'];
  if (kind !== 'html' && kind !== 'text') {
    throw new ArenaConfigError('outputKind', 'must be exactly "html" or "text"');
  }
  const arenaKind = record?.['arenaKind'];
  if (arenaKind !== undefined) {
    if (typeof arenaKind !== 'string' || arenaKind.length === 0) {
      throw new ArenaConfigError('arenaKind', 'must be a non-empty string when present');
    }
    if (arenaKind !== arenaKind.trim()) {
      throw new ArenaConfigError('arenaKind', 'must not have leading or trailing whitespace');
    }
  }
}
