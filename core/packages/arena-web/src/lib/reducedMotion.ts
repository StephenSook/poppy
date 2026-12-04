/** Root class set when the user agent reports `prefers-reduced-motion: reduce`. */
export const REDUCED_MOTION_CLASS = 'reduced-motion';

const REDUCE_QUERY = '(prefers-reduced-motion: reduce)';

/** Reads the preference once through window.matchMedia. A missing matchMedia means no preference. */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(REDUCE_QUERY).matches;
}

/**
 * Class-based mirror of the media query in `@poppy/ui/motion.css`, so the preference read through
 * matchMedia is honored in the same way: smooth scroll off and every transition and animation
 * collapsed to its end state. The duration matches the one in motion.css.
 */
export const REDUCED_MOTION_CSS =
  `html:has(.${REDUCED_MOTION_CLASS}){scroll-behavior:auto !important;}` +
  `.${REDUCED_MOTION_CLASS},.${REDUCED_MOTION_CLASS} *,` +
  `.${REDUCED_MOTION_CLASS} *::before,.${REDUCED_MOTION_CLASS} *::after{` +
  `animation-duration:0.001ms !important;animation-iteration-count:1 !important;` +
  `transition-duration:0.001ms !important;scroll-behavior:auto !important;}`;
