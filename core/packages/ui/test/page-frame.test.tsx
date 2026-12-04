// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PageFrame } from '../src/components/page-frame.tsx';

describe('PageFrame', () => {
  afterEach(cleanup);

  it('renders its children unchanged', () => {
    const { getByText } = render(
      <PageFrame>
        <p>inside</p>
      </PageFrame>,
    );
    expect(getByText('inside').parentElement?.getAttribute('data-testid')).toBe('page-frame');
  });

  it('caps the width, centers, and pads with the gutter tokens', () => {
    const { getByTestId } = render(<PageFrame>x</PageFrame>);
    const frame = getByTestId('page-frame');
    for (const cls of [
      'mx-auto',
      'max-w-(--content-max-width)',
      'px-(--grid-gutter-mobile)',
      'desktop:px-(--grid-gutter-desktop)',
    ]) {
      expect(frame.classList.contains(cls), cls).toBe(true);
    }
    expect([...frame.classList].some((c) => /^py-|^pt-|^pb-|^p-/.test(c))).toBe(false);
  });
});

describe('theme.css page background', () => {
  const css = readFileSync(resolve(import.meta.dirname, '..', 'src', 'theme.css'), 'utf8');

  it('fills html and body with the paper token', () => {
    expect(css).toMatch(/html,\s*body\s*\{[^}]*background-color:\s*var\(--color-paper\);[^}]*min-height:\s*100%;/);
    expect(css).toMatch(/\bhtml\s*\{[^}]*height:\s*100%;/);
  });
});
