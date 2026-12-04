// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Button } from '../src/components/button.tsx';
import type { ButtonVariant } from '../src/components/button.tsx';

const EXPECTED: Record<ButtonVariant, readonly string[]> = {
  primary: ['text-paper', 'bg-poppy'],
  secondary: ['text-ink', 'bg-paper', 'border-hairline'],
  ghost: ['text-ink', 'bg-paper'],
};

describe('Button', () => {
  afterEach(cleanup);

  it('keeps both the type size and the text color token', () => {
    const { getByRole } = render(<Button>Size</Button>);
    const button = getByRole('button');
    expect(button.classList.contains('text-small')).toBe(true);
    expect(button.classList.contains('text-paper')).toBe(true);
  });

  for (const variant of Object.keys(EXPECTED) as ButtonVariant[]) {
    it(`renders the ${variant} variant with token classes`, () => {
      const { getByRole } = render(<Button variant={variant}>Vote</Button>);
      const button = getByRole('button', { name: 'Vote' });
      expect(button.getAttribute('data-variant')).toBe(variant);
      for (const cls of EXPECTED[variant]) expect(button.classList.contains(cls)).toBe(true);
      expect(button.classList.contains('rounded-control')).toBe(true);
    });
  }

  it('defaults to primary', () => {
    const { getByRole } = render(<Button>Go</Button>);
    expect(getByRole('button').getAttribute('data-variant')).toBe('primary');
  });

  it('renders the child element with asChild', () => {
    const { getByRole } = render(
      <Button asChild>
        <a href="/x">Link</a>
      </Button>,
    );
    const link = getByRole('link', { name: 'Link' });
    expect(link.classList.contains('bg-poppy')).toBe(true);
  });
});
