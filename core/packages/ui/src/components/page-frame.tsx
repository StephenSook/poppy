import type { ReactNode } from 'react';
import { cn } from '../lib/cn.ts';

/**
 * The one centered wrapper every routed screen sits in. It caps the width at the content token and
 * pads the sides with the mobile gutter, then the desktop gutter from the desktop breakpoint up.
 * It adds no vertical padding, so a screen's own section spacing is not doubled.
 */
export function PageFrame({ children }: { readonly children: ReactNode }) {
  return (
    <div
      data-testid="page-frame"
      className={cn('mx-auto w-full max-w-(--content-max-width) px-(--grid-gutter-mobile) desktop:px-(--grid-gutter-desktop)')}
    >
      {children}
    </div>
  );
}
