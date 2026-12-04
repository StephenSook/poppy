import { PageFrame } from '@poppy/ui';
import { Outlet } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { REDUCED_MOTION_CLASS, REDUCED_MOTION_CSS, prefersReducedMotion } from '../lib/reducedMotion.ts';
import { BloomFooter } from './BloomFooter.tsx';
import { StatusBand } from './StatusBand.tsx';

/** Marks the style element this component adds to the document head. */
export const REDUCED_MOTION_STYLE_ATTR = 'data-arena-reduced-motion';

/**
 * The root layout. It reads `prefers-reduced-motion` once, on first render, and exposes it as the
 * `reduced-motion` class on the root element. The matching CSS goes in the document head, so it
 * is never part of the page text.
 */
export function ArenaRoot() {
  const [reduced] = useState(prefersReducedMotion);
  useEffect(() => {
    const style = document.createElement('style');
    style.setAttribute(REDUCED_MOTION_STYLE_ATTR, '');
    style.textContent = REDUCED_MOTION_CSS;
    document.head.append(style);
    return () => {
      style.remove();
    };
  }, []);
  return (
    <div data-testid="arena-root" className={reduced ? REDUCED_MOTION_CLASS : undefined}>
      <main>
        <PageFrame>
          <StatusBand />
          <Outlet />
        </PageFrame>
      </main>
      <footer>
        <BloomFooter />
      </footer>
    </div>
  );
}
