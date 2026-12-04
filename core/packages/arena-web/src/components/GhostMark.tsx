import { THEME_TOKENS } from '@poppy/ui';

// A small decorative ghost. Colors come from the @poppy/ui tokens.
const GHOST_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 56">` +
  `<path d="M4 24a20 20 0 0 1 40 0v28l-6.67-5-6.66 5L24 47l-6.67 5-6.66-5L4 52z" ` +
  `fill="${THEME_TOKENS['--color-paper']}" stroke="${THEME_TOKENS['--color-ink-3']}" stroke-width="2.5" stroke-linejoin="round"/>` +
  `<circle cx="17" cy="24" r="3" fill="${THEME_TOKENS['--color-ink-3']}"/>` +
  `<circle cx="31" cy="24" r="3" fill="${THEME_TOKENS['--color-ink-3']}"/>` +
  `</svg>`;
const GHOST_SRC = `data:image/svg+xml,${encodeURIComponent(GHOST_SVG)}`;

export interface GhostMarkProps {
  readonly testId: string;
  /** Rendered width in px. The height keeps the 40:48 ratio. Defaults to 40. */
  readonly width?: number;
  readonly height?: number;
}

/**
 * A decorative ghost drawn inline as a data-URI image. It is static, carries no text and is hidden
 * from assistive technology, so removing it changes nothing else on the screen.
 */
export function GhostMark({ testId, width = 40, height = 48 }: GhostMarkProps) {
  return (
    <img
      data-testid={testId}
      src={GHOST_SRC}
      alt=""
      aria-hidden="true"
      width={width}
      height={height}
      className="shrink-0"
    />
  );
}
