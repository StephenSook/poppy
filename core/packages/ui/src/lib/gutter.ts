import { THEME_TOKENS } from '../tokens.ts';

/** The desktop breakpoint in pixels, read from the `--breakpoint-desktop` token. */
const DESKTOP_BREAKPOINT_PX: number = Number.parseInt(THEME_TOKENS['--breakpoint-desktop'], 10);

/** Pure mapping from a viewport width to the name of the gutter token the page frame uses. */
export function gutterFor(widthPx: number): '--grid-gutter-mobile' | '--grid-gutter-desktop' {
  return widthPx >= DESKTOP_BREAKPOINT_PX ? '--grid-gutter-desktop' : '--grid-gutter-mobile';
}
