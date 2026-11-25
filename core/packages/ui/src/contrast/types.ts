import type { ColorToken } from '../tokens.ts';

/** Tokens that may be text or a text background. hairline is excluded by type. */
export type TextColorToken = Exclude<ColorToken, 'hairline'>;

export interface TextTokenPair {
  readonly foreground: TextColorToken;
  readonly background: TextColorToken;
  /** Computed contrast ratio, rounded to two decimals. */
  readonly ratio: number;
}
