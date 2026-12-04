import { Slot } from '@radix-ui/react-slot';
import { cva } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { textTokenPairClass } from '../contrast/textTokenPairClass.ts';
import type { TextColorToken } from '../contrast/types.ts';
import { cn } from '../lib/cn.ts';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost';

/** The text token pair each variant uses. Every entry is published in TEXT_TOKEN_PAIRS. */
export const BUTTON_TEXT_PAIRS: Readonly<
  Record<ButtonVariant, { readonly foreground: TextColorToken; readonly background: TextColorToken }>
> = {
  primary: { foreground: 'paper', background: 'poppy' },
  secondary: { foreground: 'ink', background: 'paper' },
  ghost: { foreground: 'ink', background: 'paper' },
};

const buttonStyles = cva(
  [
    'inline-flex items-center justify-center gap-2 rounded-control',
    'px-4 py-2 text-small font-heading font-semibold',
    'transition-opacity duration-(--duration-quick) ease-out',
    'hover:opacity-90 disabled:pointer-events-none disabled:opacity-50',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-poppy',
  ],
  {
    variants: {
      variant: {
        primary: '',
        secondary: 'border border-hairline',
        ghost: '',
      },
    },
    defaultVariants: { variant: 'primary' },
  },
);

export interface ButtonProps extends ComponentProps<'button'> {
  readonly variant?: ButtonVariant;
  /** Render the child element with the button styles instead of a button element. */
  readonly asChild?: boolean;
}

export function Button({ variant = 'primary', asChild = false, className, ...props }: ButtonProps) {
  const pair = BUTTON_TEXT_PAIRS[variant];
  const colors = textTokenPairClass('Button', pair.foreground, pair.background);
  const Component = asChild ? Slot : 'button';
  return (
    <Component
      data-variant={variant}
      className={cn(buttonStyles({ variant }), colors.className, className)}
      {...props}
    />
  );
}
