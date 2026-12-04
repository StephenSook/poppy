// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { OutputPane, buildSandboxAttr } from '../src/index.ts';

afterEach(() => {
  cleanup();
});

const tokenish = fc.constantFrom(
  'allow-scripts',
  'allow-same-origin',
  'allow-popups',
  'sandbox="allow-scripts allow-same-origin"',
  '<iframe sandbox="allow-scripts"></iframe>',
);
const outputArb = fc.oneof(fc.string({ maxLength: 200 }), fc.string({ unit: 'grapheme', maxLength: 60 }), tokenish);

describe('Feature: vote-ui, Property 8: Sandbox attribute never grants scripts or same-origin, for any output', () => {
  // **Validates: Requirements 4.6, 9.3**
  it('Feature: vote-ui, Property 8: the iframe sandbox is empty and never names allow-scripts or allow-same-origin', () => {
    fc.assert(
      fc.property(outputArb, fc.constantFrom('vote-option-a', 'vote-option-b'), (output, testId) => {
        const { container, unmount } = render(
          <OutputPane kind="html" output={output} testId={testId} label="Left (1)" />,
        );
        try {
          const frame = container.querySelector('iframe');
          expect(frame).not.toBeNull();
          expect(frame?.hasAttribute('sandbox')).toBe(true);
          const sandbox = frame?.getAttribute('sandbox') ?? 'missing';
          expect(sandbox).toBe('');
          expect(sandbox).not.toContain('allow-scripts');
          expect(sandbox).not.toContain('allow-same-origin');
          expect(frame?.getAttribute('referrerpolicy')).toBe('no-referrer');
          expect(frame?.getAttribute('srcdoc')).toBe(output);
        } finally {
          unmount();
        }
      }),
      { numRuns: 100 },
    );
  });

  it('Feature: vote-ui, Property 8: buildSandboxAttr is fixed', () => {
    expect(buildSandboxAttr()).toBe('');
  });
});

describe('Feature: vote-ui, Property 9: Text output is never interpreted as markup', () => {
  // **Validates: Requirements 4.7, 9.3**
  const markupish = fc.oneof(
    fc.string({ minLength: 1, maxLength: 200 }),
    fc.constantFrom('<script>alert(1)</script>', '&lt;b&gt;', '<img src=x onerror=1>', '  a\n\n  b\t<i>'),
    fc.array(fc.constantFrom('<', '>', '&', '/', 'b', ' ', '\n', '"', "'"), { minLength: 1, maxLength: 40 }).map((p) => p.join('')),
  );

  it('Feature: vote-ui, Property 9: the pre holds exactly one text node equal to the input', () => {
    fc.assert(
      fc.property(markupish, (output) => {
        const { container, unmount } = render(
          <OutputPane kind="text" output={output} testId="vote-option-b" label="Right (2)" />,
        );
        try {
          const pre = container.querySelector('pre');
          expect(pre).not.toBeNull();
          expect(pre?.childNodes.length).toBe(1);
          expect(pre?.firstChild?.nodeType).toBe(Node.TEXT_NODE);
          expect(pre?.firstChild?.nodeValue).toBe(output);
          expect(pre?.children.length).toBe(0);
          expect(container.querySelector('iframe')).toBeNull();
        } finally {
          unmount();
        }
      }),
      { numRuns: 100 },
    );
  });

  it('Feature: vote-ui, Property 9: empty text renders an empty pre with no element', () => {
    const { container } = render(<OutputPane kind="text" output="" testId="vote-option-a" label="Left (1)" />);
    expect(container.querySelector('pre')?.children.length).toBe(0);
    expect(container.querySelector('pre')?.textContent).toBe('');
  });
});
