/**
 * Typed mirror of the @theme block in theme.css. Each key is the CSS custom
 * property name and each value is the exact string declared in theme.css.
 * A unit test keeps the two in sync.
 */
export const THEME_TOKENS = {
  '--color-paper': '#FAFAF7',
  '--color-ink': '#161519',
  '--color-ink-2': '#55545A',
  '--color-ink-3': '#6E6D73',
  '--color-hairline': '#D9D8D3',
  '--color-poppy': '#C8143C',
  '--color-poppy-soft': '#F2A7B4',

  '--font-heading': '"Schibsted Grotesk", ui-sans-serif, system-ui, sans-serif',
  '--font-mono': '"JetBrains Mono", ui-monospace, "SFMono-Regular", monospace',

  '--text-display': 'clamp(40px, 5.2vw, 88px)',
  '--text-display--line-height': '0.95',
  '--font-weight-display': '700',
  '--text-h2': 'clamp(28px, 3vw, 48px)',
  '--font-weight-h2': '600',
  '--text-body': '16px',
  '--text-body--line-height': '24px',
  '--text-small': '14px',
  '--text-small--line-height': '20px',
  '--text-label': '12px',
  '--text-label--line-height': '16px',
  '--tracking-heading': '-0.02em',
  '--tracking-label': '0.04em',

  '--breakpoint-desktop': '768px',
  '--grid-columns-desktop': '12',
  '--grid-gutter-desktop': '24px',
  '--grid-columns-mobile': '4',
  '--grid-gutter-mobile': '16px',
  '--content-max-width': '1440px',

  '--radius-control': '4px',
  '--radius-panel': '0px',

  '--duration-instant': '120ms',
  '--duration-quick': '200ms',
  '--duration-base': '320ms',
  '--duration-slow': '560ms',
  '--ease-out': 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  '--ease-in-out': 'cubic-bezier(0.65, 0, 0.35, 1)',
} as const;

export type ThemeTokenName = keyof typeof THEME_TOKENS;

export type ColorToken = 'paper' | 'ink' | 'ink-2' | 'ink-3' | 'hairline' | 'poppy' | 'poppy-soft';
