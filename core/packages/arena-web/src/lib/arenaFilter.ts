import type { ArenaConfig } from '../arenaConfig.ts';

/**
 * The one place the item's `arenaKind` is read. The generated client does not carry the field on
 * `GET /v1/arenas` items yet, so it is read as an optional field. When the generated type gains
 * it, only this parameter type changes.
 */
export function arenaMatchesConfig<T extends object>(
  item: T & { readonly arenaKind?: string },
  config: ArenaConfig,
): boolean {
  return item.arenaKind === undefined || item.arenaKind === config.arenaKind;
}
