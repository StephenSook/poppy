// @vitest-environment jsdom
// ui-polish task 1: the routed content sits inside the page frame, inside main.
// judge-door task 4: the status band sits in the same frame, above the routed content.
import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderArenaRoot, stubStatusFetch } from './fixtures/renderRoot.tsx';

describe('ArenaRoot page frame', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('wraps the routed content in the page frame and keeps the root id and footer text', async () => {
    stubStatusFetch();
    const { findByTestId, getByText } = renderArenaRoot(['/']);
    const arenaRoot = await findByTestId('arena-root');
    const frame = await findByTestId('page-frame');
    expect(frame.parentElement?.tagName).toBe('MAIN');
    expect(frame.contains(getByText('page /'))).toBe(true);
    expect(arenaRoot.querySelector('footer')?.textContent).toBe('poppy');
  });

  it('puts the status band in the page frame, before the routed content', async () => {
    stubStatusFetch();
    const { findByTestId, getByText } = renderArenaRoot(['/']);
    const frame = await findByTestId('page-frame');
    const band = await findByTestId('home-band');
    expect(frame.contains(band)).toBe(true);
    expect(band.compareDocumentPosition(getByText('page /')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
