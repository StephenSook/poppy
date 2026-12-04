// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { OutputPane, OutputPaneGroup, PANE_LAYOUT_CSS, layoutFor } from '../src/index.ts';

afterEach(() => {
  cleanup();
});

describe('layoutFor', () => {
  it('stacks at 390 and below 768', () => {
    expect(layoutFor(390)).toBe('stacked');
    expect(layoutFor(767)).toBe('stacked');
  });
  it('is side by side at 768 and above', () => {
    expect(layoutFor(768)).toBe('side-by-side');
    expect(layoutFor(1440)).toBe('side-by-side');
  });
  it('writes the token breakpoint into the container query', () => {
    expect(PANE_LAYOUT_CSS).toContain('@container (min-width:768px)');
  });
});

describe('OutputPane', () => {
  it('html kind renders a sandboxed iframe with a title and a visible side label', () => {
    const { container, getByText } = render(
      <OutputPane kind="html" output="<p>hi</p>" testId="vote-option-a" label="Option A" />,
    );
    const frame = container.querySelector('iframe');
    expect(frame?.getAttribute('title')).toBe('Option A output');
    expect(frame?.getAttribute('data-testid')).toBe('vote-option-a');
    expect(container.querySelector('pre')).toBeNull();
    expect(getByText('Option A')).toBeTruthy();
  });

  it('text kind renders no iframe and keeps whitespace styling', () => {
    const { container } = render(
      <OutputPane kind="text" output={'a\n  b'} testId="vote-option-b" label="Option B" />,
    );
    expect(container.querySelector('iframe')).toBeNull();
    const pre = container.querySelector('pre');
    expect(pre?.className).toContain('whitespace-pre-wrap');
    expect(pre?.textContent).toBe('a\n  b');
  });

  it('group renders the layout style and both panes', () => {
    const { container } = render(
      <OutputPaneGroup>
        <OutputPane kind="text" output="x" testId="vote-option-a" label="Option A" />
        <OutputPane kind="text" output="y" testId="vote-option-b" label="Option B" />
      </OutputPaneGroup>,
    );
    expect(container.querySelector('style')?.textContent).toBe(PANE_LAYOUT_CSS);
    expect(container.querySelectorAll('pre').length).toBe(2);
  });
});
