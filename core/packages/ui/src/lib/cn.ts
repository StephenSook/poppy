import { clsx } from 'clsx';
import type { ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// Teach the merger the theme's custom type scale so text-small (size) and
// text-ink (color) are not treated as the same group.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ['display', 'h2', 'body', 'small', 'label'],
    },
  },
});

/** Joins class names and resolves conflicting Tailwind utilities. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
