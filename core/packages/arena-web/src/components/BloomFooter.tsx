/**
 * The large footer wordmark. It is real, lowercase text set in the heading font at the display
 * size token (fluid, 40px to 88px, so five letters fit a 390px screen). It has no image, no
 * external asset and no animation, so it looks the same under `prefers-reduced-motion`.
 * The `heading` utility uppercases text, so `lowercase` restores the brand spelling.
 */
export function BloomFooter() {
  return (
    <p
      data-testid="bloom-footer"
      className="heading lowercase text-display text-ink overflow-hidden py-8 text-center"
    >
      poppy
    </p>
  );
}
