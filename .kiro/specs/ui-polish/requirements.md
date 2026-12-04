# Requirements Document

## Introduction

The vote UI (spec `vote-ui`) is live on real data at the two deployed arenas. This spec polishes
the shared screens in `core/packages/arena-web` (and the thin apps) to match
`.kiro/steering/design.md` and the approved brief: a page frame, the landing frame (row 4.15), a
mouse-safe focus ring, a bloom wordmark footer, verdict interval bars (row 4.17), two-pane vote
framing, and small Halloween copy already mostly in place. No new dependency. No mock numbers -
every number shown comes from `GET /v1/status`, `GET /v1/verdicts`, or the existing engine-parsed
verdict. No change to `core/packages/contract`, the server, or the Testid_Contract's test ids.

Assumptions made with no user round-trip (founder asked for no questions this turn):

- **Side labels.** The brief's "Left (1)" / "Right (2)" / tie "T" are new *visible text only* for
  the existing `VOTE_LABELS` ('Option A' / 'Option B' / 'Tie'), consistent with the blinding rule
  that a side label names a position only, never identity. The `vote-option-a` / `vote-option-b`
  test ids in the committed Testid_Contract (`core/packages/arena-web/testids.ts`) are unchanged.
- **Verdict as-of time.** `VerdictResponse` carries no as-of time today (confirmed: no such field
  in `core/packages/contract/openapi.json`, and `verdictAsOf()` already returns `null` as a seam
  for a future additive field). The interval bar shows n and the interval always, and the as-of
  line only when `verdictAsOf()` returns non-null - never a fabricated time.
- **Status line wording.** "Model spend used of the cap" reads `modelBudget.usedUsd` /
  `modelBudget.capUsd`; "runs completed" reads `runsCompleted.count`. Any of these may be `null`
  (not yet measured) - the status line shows the honest "not yet measured" state per field rather
  than a zero.
- **"Bloom wordmark"** means a large static lowercase "poppy" footer set in the existing heading
  font and type tokens (no new font, no image, no animation on the main path beyond what the
  reduced-motion rules already allow for a one-time, skippable effect - here scoped to CSS only,
  no motion, since the brief says "static under prefers-reduced-motion" and no bloom-specific
  motion token exists today). No new dependency is introduced to add any animation at all.
- **Mischief scope.** `JoinScreen` already reads "Trick or treat?" and `ErrorPanel` already draws
  an inline SVG ghost; `HomeScreen`/`VerdictScreen` already say "Lights out" for empty states.
  This spec's task 7 only confirms/extends consistency (e.g., reusing the ghost mark where an
  empty state has no illustration yet) and adds no new copy surface.

## Glossary

- **Page frame**: the centered, max-width container with token-driven gutters that every routed
  screen renders inside.
- **Landing frame**: the Home screen's sticky wordmark band plus live status line plus numbered
  arena list (brief row 4.15).
- **Interval bar**: the bar visualization of a workflow's win-rate point estimate and its
  lower/upper interval on the verdict detail screen (brief row 4.17).
- **Bloom wordmark footer**: the large static lowercase "poppy" footer mark.
- **As-of time**: the timestamp a verdict was computed at; not present in the contract today.

## Requirements

### Requirement 1: Page frame

**User Story:** As a voter on a phone or a desktop, I want every screen to sit inside one
readable, centered frame with no stray white edge, so the app feels intentional at any width.

#### Acceptance Criteria

1. WHEN any screen renders THEN the system SHALL set the `paper` token color as the background of
   both `html` and `body`, covering the full viewport height even when page content is shorter
   than the viewport.
2. WHEN any screen renders at a 390px viewport width THEN the system SHALL NOT produce horizontal
   scroll (`document.documentElement.scrollWidth` SHALL equal `document.documentElement.clientWidth`).
3. WHEN any screen renders THEN the system SHALL wrap the routed content in one container capped
   at `--content-max-width` (1440px), centered, with side padding equal to
   `--grid-gutter-mobile` (16px) below the desktop breakpoint and `--grid-gutter-desktop` (24px)
   at or above it.
4. IF a screen already sets its own outer padding (e.g. existing `section` wrappers) THEN the
   system SHALL NOT double that padding inside the new frame.

### Requirement 2: Landing frame (row 4.15)

**User Story:** As a judge opening the app for the first time, I want to see the lowercase
wordmark, a live status line backed by real numbers, and a clean numbered list of arenas, so I
trust the numbers and know what to do next.

#### Acceptance Criteria

1. WHEN the Home screen mounts THEN the system SHALL render a sticky top band containing the
   lowercase wordmark "poppy" that remains visible while the arena list scrolls underneath it.
2. WHEN the Home screen mounts THEN the system SHALL fetch `GET /v1/status` and render a status
   line showing model spend used of the cap and runs completed, with every number read from the
   response and never hard-coded.
3. IF a `GET /v1/status` field value is `null` THEN the system SHALL render that field's honest
   "not yet measured" state instead of a zero or a dash with no label.
4. IF `GET /v1/status` fails THEN the system SHALL show the existing `ErrorPanel` with retry and
   SHALL NOT show a fabricated status line.
5. WHEN the Home screen renders the arena list THEN the system SHALL render each arena as a
   numbered index row (`01`, `02`, ...) separated by a 3px ink-colored rule, using the existing
   arena data only.
6. WHEN the Home screen renders THEN the system SHALL present exactly one primary call-to-action
   control on the screen (the existing secondary "Join" link per-row and "Have an invite code?"
   control are reconciled so only one carries the primary visual treatment).

### Requirement 3: Mouse-safe, keyboard-visible focus

**User Story:** As a mouse user I don't want to see a focus box flash on every route change; as a
keyboard user I need a clearly visible ring so I never lose my place.

#### Acceptance Criteria

1. WHEN a route changes and `useHeadingFocus` moves focus to the new heading programmatically
   THEN the system SHALL NOT render any visible focus outline on that heading for a mouse-driven
   focus (i.e. the heading uses `:focus` with no outline, never `:focus` with a default outline).
2. WHEN any interactive element (link, button, input) receives focus via keyboard THEN the system
   SHALL render a visible `:focus-visible` outline using the `poppy` token color, meeting a 3:1
   non-text contrast ratio against its adjacent background per WCAG 2.2 AA (1.4.11).
3. WHEN any interactive element receives focus via mouse click THEN the system SHALL NOT render
   the `:focus-visible` outline (only `:focus-visible`, never plain `:focus`, drives the ring).

### Requirement 4: Bloom wordmark footer

**User Story:** As a visitor scrolling to the bottom of any screen, I want a confident, lowercase
"poppy" mark that doesn't move if I've asked for reduced motion.

#### Acceptance Criteria

1. WHEN any screen's footer renders THEN the system SHALL show the text "poppy" in lowercase, set
   at a large display size using the existing heading font and tokens, with no image and no
   external asset.
2. WHEN `prefers-reduced-motion: reduce` is set THEN the footer wordmark SHALL render in its final,
   static state with no animation, consistent with `ArenaRoot`'s existing reduced-motion class.
3. WHEN `prefers-reduced-motion` is not set THEN the footer wordmark SHALL still not introduce any
   WebGL, GSAP, or three.js usage, and SHALL animate only `transform` and/or `opacity` if it
   animates at all.

### Requirement 5: Verdict interval bars (row 4.17)

**User Story:** As a judge reading a verdict, I want to see each workflow's win-rate interval as a
bar with the exact numbers next to it, so I don't have to trust color alone, and I want an honest
message when there's nothing to show yet.

#### Acceptance Criteria

1. WHEN a verdict detail loads successfully and parses THEN the system SHALL render, per workflow
   entry, a bar visualizing the point estimate and the lower/upper interval already computed by
   the engine, alongside the existing text interval, n, and (when available) as-of values - never
   color alone, per the existing `listed`/`not listed` text-plus-icon pattern.
2. WHEN the verdict response carries no as-of time (the seam `verdictAsOf()` returns `null`) THEN
   the system SHALL omit the as-of line entirely and SHALL NOT invent a time.
3. WHEN the round is not complete (the existing `not-complete` 404 path) THEN the system SHALL
   continue to show the existing "not enough votes yet" text and SHALL NOT render a bar with
   placeholder data.
4. WHEN `prefers-reduced-motion: reduce` is set THEN the bar SHALL render fully drawn with no
   transition. WHEN reduced motion is not set THEN the bar MAY animate once on mount, using only
   `transform` and/or `opacity`, and SHALL NOT redraw on subsequent re-renders of the same data.

### Requirement 6: Vote screen panes

**User Story:** As a voter judging two outputs, I want each pane clearly labeled by position, and
the HTML pane tall enough to actually evaluate a landing page, with the pane stacking sanely on
my phone.

#### Acceptance Criteria

1. WHEN the Vote screen renders a pair THEN the system SHALL label the two panes "Left (1)" and
   "Right (2)" and SHALL label the tie control "T", replacing the current "Option A"/"Option
   B"/"Tie" text while keeping the existing `vote-option-a`/`vote-option-b` test ids unchanged.
2. WHEN the output kind is `html` and the viewport is at or above the desktop breakpoint THEN the
   system SHALL size the iframe pane to at least 70% of the viewport height.
3. WHEN the output kind is `html` and content inside the iframe exceeds the pane's height THEN the
   pane SHALL scroll inside its own frame without scrolling the outer page.
4. WHEN the viewport is below the desktop breakpoint THEN the two panes SHALL stack vertically,
   consistent with the existing `layoutFor`/container-query behavior in `lib/layout.ts`.

### Requirement 7: Mischief consistency

**User Story:** As a judge, I want the small Halloween touches to read as deliberate and
consistent wherever the app has nothing to show, without adding new copy surfaces or hurting
clarity.

#### Acceptance Criteria

1. WHEN the Home screen or the Verdict list/detail shows an empty or not-complete state THEN the
   system SHALL continue to show the existing "Lights out" label exactly as today, with no new
   wording introduced.
2. WHEN the Join screen renders its invite form THEN the system SHALL continue to show "Trick or
   treat?" exactly as today.
3. WHEN an empty state (Home empty list, Verdict empty list) has no illustration today THEN the
   system SHALL reuse the existing inline ghost SVG from `ErrorPanel` (extracted to a shared,
   tree-shakeable component) with `aria-hidden="true"`, decorative only, never the sole means of
   conveying the state.
