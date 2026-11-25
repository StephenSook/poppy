import { TEXT_TOKEN_PAIRS } from './pairs.ts';
import type { TextColorToken } from './types.ts';

const TEXT_CLASS: Record<TextColorToken, string> = {
  paper: 'text-paper',
  ink: 'text-ink',
  'ink-2': 'text-ink-2',
  'ink-3': 'text-ink-3',
  poppy: 'text-poppy',
  'poppy-soft': 'text-poppy-soft',
};

const BACKGROUND_CLASS: Record<TextColorToken, string> = {
  paper: 'bg-paper',
  ink: 'bg-ink',
  'ink-2': 'bg-ink-2',
  'ink-3': 'bg-ink-3',
  poppy: 'bg-poppy',
  'poppy-soft': 'bg-poppy-soft',
};

export interface TextTokenClasses {
  readonly text: string;
  readonly background: string;
  readonly className: string;
}

/**
 * Declares the text and background tokens a component uses and returns their
 * class names. It is a plain function and calls no React hook. In dev and test
 * builds it throws, naming the component and the pair, when the pair is not
 * published or is (poppy, ink).
 */
export function textTokenPairClass(
  component: string,
  foreground: TextColorToken,
  background: TextColorToken,
): TextTokenClasses {
  if (process.env.NODE_ENV !== 'production') {
    const label = `(${foreground}, ${background})`;
    if (foreground === 'poppy' && background === 'ink') {
      throw new Error(
        `${component}: text token pair ${label} is banned. poppy is never text on ink, use poppy-soft.`,
      );
    }
    const listed = TEXT_TOKEN_PAIRS.some(
      (pair) => pair.foreground === foreground && pair.background === background,
    );
    if (!listed) {
      throw new Error(`${component}: text token pair ${label} is not in TEXT_TOKEN_PAIRS.`);
    }
  }
  const text = TEXT_CLASS[foreground];
  const bg = BACKGROUND_CLASS[background];
  return { text, background: bg, className: `${text} ${bg}` };
}
