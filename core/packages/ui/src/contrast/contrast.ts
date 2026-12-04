import { THEME_TOKENS, type ColorToken } from '../tokens.ts';

/** Minimum WCAG contrast ratio for normal text. */
export const MIN_TEXT_RATIO = 4.5;

function channel(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/** WCAG 2.x relative luminance of a six digit sRGB hex color (with leading hash). */
export function relativeLuminance(hex: string): number {
  const match = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(hex);
  if (match === null) throw new Error(`not a six digit hex color: ${hex}`);
  const r = channel(parseInt(match[1] ?? '', 16));
  const g = channel(parseInt(match[2] ?? '', 16));
  const b = channel(parseInt(match[3] ?? '', 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two hex colors, unrounded. */
export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Round a ratio to two decimal places, as published. */
export function roundRatio(ratio: number): number {
  return Math.round(ratio * 100) / 100;
}

/** Hex value of a color token, read from the typed theme mirror. */
export function tokenHex(token: ColorToken): string {
  return THEME_TOKENS[`--color-${token}`];
}

/** Unrounded contrast ratio between two color tokens. */
export function tokenRatio(foreground: ColorToken, background: ColorToken): number {
  return contrastRatio(tokenHex(foreground), tokenHex(background));
}
