---
inclusion: fileMatch
fileMatchPattern: ["apps/**", "core/packages/ui/**", "core/packages/arena-web/**"]
---

# Design rules

These are our own approved values.

## Colors (tokens)
- paper #FAFAF7: background.
- ink #161519: text, dark stage.
- ink-2 #55545A: secondary text.
- ink-3 #6E6D73: captions, dates.
- hairline #D9D8D3: grid lines and borders only.
- poppy #C8143C: accent, primary button, the workflow side of a result.
- poppy-soft #F2A7B4: accent text on the dark stage. poppy itself is never text on ink.
- Never show a verdict or a side by color alone. Always add a text label plus an icon or pattern.
- Text contrast is at least 4.5:1.

## Fonts (SIL OFL, self-hosted)
- Schibsted Grotesk for headings and UI. Headings are uppercase with tight tracking.
- JetBrains Mono for numbers, n, intervals, dates and small uppercase labels.

## Type
- Display: clamp(40px, 5.2vw, 88px), weight 700, line-height 0.95, uppercase.
- h2: clamp(28px, 3vw, 48px), weight 600.
- Body: 16/24.
- Small: 14/20.
- Label: 12/16, mono, uppercase, tracking +0.04em.

## Grid
- 12 columns on desktop, 4 on mobile.
- Gutter: 24px on desktop, 16px on mobile.
- Max width 1440px.
- Square panels.
- Inputs and buttons have a 4px radius.
- Visible hairline column lines on landing pages only.

## Motion tokens
- instant 120ms, quick 200ms, base 320ms, slow 560ms.
- ease-out: cubic-bezier(0.2, 0.8, 0.2, 1).
- ease-in-out: cubic-bezier(0.65, 0, 0.35, 1).
- Use linear for anything scrubbed by scroll.
- Stagger: 30ms and 60ms.
- The landing intro is at most 2100ms and plays once per session.
- Any click, key or scroll skips the intro to its end.

## Reduced motion
- Every animation has a still version.
- The intro shows its final frame.
- Smooth scroll is off.
- Page transitions are a 120ms fade or nothing.

## Performance
- Animate only transform and opacity.
- No WebGL on the main path.
- No layout shift from the intro.

## Screens
- One job per screen, and few words.
- The vote screen has no decorative motion. Keys 1 and 2 vote.
- Results show n, the as-of date and a raw-runs link next to every number.

## Libraries
- Lenis on landing pages only.
- Motion for React UI motion.
- CSS scroll-driven animations and the View Transitions API first, where they fit.
- Do not use GSAP or three.js.

## Never
- An intro with no skip.
- Analytics before consent.
- Debug panels or localhost references in production.
- Text below 4.5:1 contrast.

## Brand
- "poppy" is always lowercase, including the footer wordmark.
