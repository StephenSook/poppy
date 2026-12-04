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
      <OutputPane kind="html" output="<p>hi</p>" testId="vote-option-a" label="Left (1)" />,
    );
    const frame = container.querySelector('iframe');
    expect(frame?.getAttribute('title')).toBe('Left (1) output');
    expect(frame?.getAttribute('data-testid')).toBe('vote-option-a');
    expect(container.querySelector('pre')).toBeNull();
    expect(getByText('Left (1)')).toBeTruthy();
  });

  it('html kind grows to 70vh from the desktop breakpoint and stays sandboxed; text kind does not', () => {
    const html = render(<OutputPane kind="html" output="<p>hi</p>" testId="vote-option-a" label="Left (1)" />);
    const frame = html.container.querySelector('iframe');
    expect(frame?.className).toContain('h-96');
    expect(frame?.className).toContain('desktop:h-[70vh]');
    expect(frame?.className).toContain('desktop:min-h-[70vh]');
    expect(frame?.getAttribute('sandbox')).toBe('');
    expect(html.container.querySelector('figure')?.className).toContain('border-2');
    cleanup();
    const text = render(<OutputPane kind="text" output="x" testId="vote-option-b" label="Right (2)" />);
    const pre = text.container.querySelector('pre');
    expect(pre?.className).not.toContain('desktop:h-[70vh]');
    expect(pre?.className).toContain('overflow-auto');
    expect(pre?.className).toContain('max-h-96');
  });

  it('text kind renders no iframe and keeps whitespace styling', () => {
    const { container } = render(
      <OutputPane kind="text" output={'a\n  b'} testId="vote-option-b" label="Right (2)" />,
    );
    expect(container.querySelector('iframe')).toBeNull();
    const pre = container.querySelector('pre');
    expect(pre?.className).toContain('whitespace-pre-wrap');
    expect(pre?.textContent).toBe('a\n  b');
  });

  it('group renders the layout style and both panes', () => {
    const { container } = render(
      <OutputPaneGroup>
        <OutputPane kind="text" output="x" testId="vote-option-a" label="Left (1)" />
        <OutputPane kind="text" output="y" testId="vote-option-b" label="Right (2)" />
      </OutputPaneGroup>,
    );
    expect(container.querySelector('style')?.textContent).toBe(PANE_LAYOUT_CSS);
    expect(container.querySelectorAll('pre').length).toBe(2);
  });
});
