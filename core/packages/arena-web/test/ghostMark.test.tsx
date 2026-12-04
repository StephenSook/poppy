// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { GhostMark } from '../src/index.ts';

afterEach(cleanup);

describe('GhostMark', () => {
  it('renders a decorative inline image with empty alt, aria-hidden and no text', () => {
    const { getByTestId, container } = render(<GhostMark testId="some-ghost" />);
    const ghost = getByTestId('some-ghost');
    expect(ghost.tagName).toBe('IMG');
    expect(ghost.getAttribute('alt')).toBe('');
    expect(ghost.getAttribute('aria-hidden')).toBe('true');
    expect(ghost.getAttribute('src')?.startsWith('data:image/svg+xml,')).toBe(true);
    expect(container.textContent).toBe('');
  });

  it('accepts a smaller size and has no animation class', () => {
    const { getByTestId } = render(<GhostMark testId="small-ghost" width={20} height={24} />);
    const ghost = getByTestId('small-ghost');
    expect(ghost.getAttribute('width')).toBe('20');
    expect(ghost.className).not.toMatch(/animate|transition/);
  });
});
