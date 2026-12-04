import { useEffect, useRef, type RefObject } from 'react';

/**
 * Returns a ref for a screen's root heading and moves focus to it on mount and whenever `key`
 * changes. Give the heading `tabIndex={-1}` so it can take focus without joining the tab order.
 * Pass a key that changes only when the screen's purpose changes.
 */
export function useHeadingFocus(key: string | number | boolean = ''): RefObject<HTMLHeadingElement | null> {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, [key]);
  return ref;
}
