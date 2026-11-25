// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { textTokenPairClass } from '../src/contrast/textTokenPairClass.ts';
import type { TextColorToken } from '../src/contrast/types.ts';

interface SampleProps {
  readonly name: string;
  readonly fg: TextColorToken;
  readonly bg: TextColorToken;
}

function Sample({ name, fg, bg }: SampleProps) {
  const classes = textTokenPairClass(name, fg, bg);
  return (
    <p data-testid="sample" className={classes.className}>
      text
    </p>
  );
}

function renderSample(name: string, fg: TextColorToken, bg: TextColorToken) {
  return render(<Sample name={name} fg={fg} bg={bg} />);
}

describe('textTokenPairClass', () => {
  beforeEach(() => {
    // React logs caught render errors. Keep test output readable.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns token utility classes for a listed pair', () => {
    const { getByTestId } = renderSample('Card', 'ink', 'paper');
    expect(getByTestId('sample').className).toBe('text-ink bg-paper');
  });

  it('throws naming the component and pair for an unlisted pair', () => {
    expect(() => renderSample('Badge', 'ink-3', 'ink')).toThrow(/Badge.*\(ink-3, ink\)/);
  });

  it('throws naming the component for poppy text on ink', () => {
    expect(() => renderSample('Banner', 'poppy', 'ink')).toThrow(/Banner.*\(poppy, ink\).*banned/);
  });
});
