import { THEME_TOKENS } from '@poppy/ui';

export type PaneLayout = 'stacked' | 'side-by-side';

/** The desktop breakpoint in pixels, read from the existing `--breakpoint-desktop` token. */
export const DESKTOP_BREAKPOINT_PX: number = Number.parseInt(THEME_TOKENS['--breakpoint-desktop'], 10);

/** Class of the container element and of the grid inside it that holds the two output panes. */
export const PANE_GROUP_CLASS = 'arena-pane-group';
export const PANE_GRID_CLASS = 'arena-pane-grid';

/** Pure mapping from a width in pixels to the pane layout. */
export function layoutFor(widthPx: number): PaneLayout {
  return widthPx >= DESKTOP_BREAKPOINT_PX ? 'side-by-side' : 'stacked';
}

/**
 * Container-query CSS for the pane group. Panes stack by default and sit side by side once the
 * container is as wide as the desktop breakpoint. A container query cannot read a custom
 * property, so the pixel value comes from the same token and is written into the rule. Gaps use
 * the existing grid gutter tokens.
 */
export const PANE_LAYOUT_CSS =
  `.${PANE_GROUP_CLASS}{container-type:inline-size;}` +
  `.${PANE_GRID_CLASS}{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--grid-gutter-mobile);}` +
  `@container (min-width:${String(DESKTOP_BREAKPOINT_PX)}px){` +
  `.${PANE_GRID_CLASS}{grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--grid-gutter-desktop);}` +
  `}`;
