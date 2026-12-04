# Design Document

## Overview

This is a UI-only polish pass over the already-live `vote-ui` screens in
`core/packages/arena-web`, the shared `@poppy/ui` kit, and the two thin apps. No contract,
server, or test-id change. Seven pieces, each independently shippable:

1. `PageFrame` component + root CSS for the page background and gutters.
2. Landing frame on `HomeScreen`: sticky wordmark band, a `useStatus` hook backed by
   `GET /v1/status`, numbered rows, one primary action.
3. CSS-only focus fix: `:focus` outline removed, `:focus-visible` outline kept, on headings and
   interactive elements.
4. `BloomFooter` component replacing the plain footer in `ArenaRoot`.
5. `IntervalBar` component added inside `VerdictBlock`.
6. `OutputPane`/`VoteScreen` label and height changes.
7. A shared `GhostMark` component extracted from `ErrorPanel`, reused in empty states.

All code lives in `core/packages/arena-web/src` and `core/packages/ui/src` (no app name), per
existing convention. Both apps pick up changes with no app-side code beyond what already imports
`@poppy/ui/theme.css` and the shared screens.

## Steering Document Alignment

### Technical Standards (tech.md)
TypeScript strict, no new dependency (every piece uses existing tokens, Tailwind utilities, and
already-approved packages: `@poppy/ui`, `@tanstack/react-router`, `@tanstack/react-query`,
`class-variance-authority`, `@radix-ui/react-slot`). Vitest + fast-check (`numRuns >= 100`),
property tests tagged `Feature: ui-polish, Property N`.

### Project Structure (structure.md)
Changes stay inside `core/packages/{arena-web,ui}`; no file names or imports reference either app.
The two apps are untouched except that their already-imported `@poppy/ui/theme.css` picks up the
new root CSS automatically - no app file edits are needed.

### Design Rules (design.md steering)
Uses only the seven published color tokens, the two fonts already loaded, the published type
scale, the 4px/0px radii, the published motion tokens and the existing reduced-motion mechanism
(`ArenaRoot` + `REDUCED_MOTION_CSS`). No color-alone signal: the interval bar always pairs with
the existing text interval/n/label. No GSAP/three.js/WebGL anywhere.

## Code Reuse Analysis

### Existing Components to Leverage
- `textTokenPairClass`, `THEME_TOKENS`, `Button` (`@poppy/ui`) - reused as-is for every new piece.
- `useHeadingFocus` - reused unchanged; only the CSS around it changes (Requirement 3).
- `lib/layout.ts` (`layoutFor`, `PANE_GRID_CLASS`, container-query breakpoint) - reused unchanged
  for Requirement 6's stacking; only pane height classes are added alongside it.
- `ErrorPanel`'s inline ghost markup - extracted into a new shared `GhostMark` component with the
  exact same SVG, colors, and `aria-hidden` contract; `ErrorPanel` is refactored to consume it so
  behavior and existing tests are unaffected.
- `VerdictBlock`, `VerdictScreen`, `verdictAsOf` - unchanged contracts; `VerdictBlock` gains one
  new child (`IntervalBar`) and nothing else moves.
- `HomeScreen`, `VoteScreen`, `JoinScreen`, `ArenaRoot` - edited in place; existing test ids and
  exported constants (`HOME_TEST_IDS`, `VOTE_LABELS`, `JOIN_HALLOWEEN_TEXT`, etc.) kept stable
  except the two label value changes called out in Requirement 6.

### Integration Points
- `GET /v1/status`: the generated client already exposes `useGetV1Status` (mirrors
  `useGetV1Arenas` used by the existing `useArenas.ts`). A new `useStatus.ts` hook wraps it the
  same way, unwrapped with the existing `unwrap` helper, and is exported from the barrel.
- `core/packages/ui/src/theme.css`: the page-frame background and gutter rules are added here, so
  both apps inherit them automatically through the import already in each `main.tsx`.
- No new route, no new screen file - `HomeScreen.tsx` and `VoteScreen.tsx` are edited, `VerdictBlock.tsx`
  gains a child, `ArenaRoot.tsx`'s footer markup is replaced.

## Architecture

```mermaid
graph TD
  ThemeCSS["@poppy/ui/theme.css (new: html/body background, focus rules)"] --> ArenaRoot
  ArenaRoot["ArenaRoot (PageFrame wraps Outlet, BloomFooter replaces plain footer)"] --> HomeScreen
  ArenaRoot --> VoteScreen
  ArenaRoot --> VerdictScreen
  HomeScreen["HomeScreen (sticky band, useStatus, numbered rows)"] --> useStatus["useStatus (GET /v1/status)"]
  VerdictScreen --> VerdictBlock["VerdictBlock (+ IntervalBar child)"]
  VoteScreen --> OutputPane["OutputPane (new labels, new height classes)"]
  ErrorPanel --> GhostMark["GhostMark (extracted, shared)"]
  HomeScreen -. empty state .-> GhostMark
  VerdictScreen -. empty state .-> GhostMark
```

## Components and Interfaces

### `PageFrame` (new, `core/packages/ui/src/components/page-frame.tsx`)
- **Purpose:** the one centered, gutter-padded, max-width wrapper every route's content sits in.
- **Interfaces:** `function PageFrame({ children }: { children: ReactNode }): JSX.Element`.
- **Dependencies:** `cn` only.
- **Reuses:** `--content-max-width`, `--grid-gutter-mobile`, `--grid-gutter-desktop` tokens
  already defined in `theme.css`; a Tailwind arbitrary-value class reads them
  (`max-w-(--content-max-width) mx-auto px-(--grid-gutter-mobile) desktop:px-(--grid-gutter-desktop)`),
  no new token.
- Mounted once, inside `ArenaRoot`'s `<main>`, wrapping `<Outlet />`. Individual screens' own
  `section` padding is unchanged (Requirement 1.4) - `PageFrame` only adds the outer gutter and
  cap, screens keep their internal `gap-*` spacing.

### `theme.css` additions (root background + focus)
- `html, body { background-color: var(--color-paper); min-height: 100%; }` plus `height: 100%` on
  `html` so the color fills the viewport even for short content (Requirement 1.1).
- A new `@utility heading-focus` (or equivalent plain CSS rule scoped to `[tabindex="-1"]`
  headings) sets `outline: none` on `:focus` and leaves `:focus-visible` alone, so the existing
  `focus-visible:outline-*` Tailwind classes already on headings (`HomeScreen`, `VerdictScreen`,
  `VoteScreen`, `JoinScreen`) keep working for keyboard users while the programmatic
  `ref.current?.focus()` call from `useHeadingFocus` no longer paints a box for a mouse-driven
  click-then-navigate flow (Requirement 3.1-3.3). Concretely: replace each heading's implicit
  default `focus:outline` (browser default) with an explicit `outline-none focus-visible:outline-2
  focus-visible:outline-offset-2 focus-visible:outline-poppy` class, matching the pattern already
  used on links (`strongFocus`, `focusClass` constants in the existing screens).

### `useStatus` (new, `core/packages/arena-web/src/hooks/useStatus.ts`)
- **Purpose:** wraps `GET /v1/status` one-to-one, same pattern as `useArenas.ts`.
- **Interfaces:** `export function useStatus()` → `useGetV1Status({ query: { select: unwrap } })`.
- **Dependencies:** `@poppy/api-client`'s generated `useGetV1Status`, existing `unwrap`.
- **Reuses:** `unwrap` exactly as `useArenas` does.

### `formatStatusLine` (new, `core/packages/arena-web/src/lib/statusLine.ts`)
- **Purpose:** pure function, `StatusResponse → { spendText: string; runsText: string }`, each
  either a formatted number or the literal "not yet measured" when the source field is `null`.
  Isolating this as a pure function makes Requirement 2.2/2.3 property-testable without a network
  mock.
- **Interfaces:** `export function formatStatusLine(status: StatusResponse): { spendText: string; runsText: string }`.
- No rounding beyond `toFixed(2)` for USD; `capUsd` is always present and non-zero per the schema.

### `HomeScreen` changes
- Sticky band: a `<div className="sticky top-0 ...">` wrapping the existing wordmark + new status
  line, placed above the existing `<header>`; the arena `<ul>` scrolls under it (page-level
  scroll, not a new scroll container, since `PageFrame` doesn't clip overflow).
- Status line: replaces the static `config.statusLine` text with `useStatus()` output run through
  `formatStatusLine`; on error, renders the existing `ErrorPanel`; on pending, the existing
  "Loading" status text pattern already used elsewhere in the file.
- Numbered rows: `visible.map((item, index) => ...)` prefixes each row with
  `String(index + 1).padStart(2, '0')` in a `label` (mono) span before the heading text; the
  existing `border-b border-hairline` becomes a 3px rule via a new `border-b-[3px]` class (the
  existing single hairline divider token stays 1px everywhere else per design.md, so this list
  gets its own explicit `3px` utility rather than changing the shared `--hairline` border-width).
- One primary action: the per-row "Join" `Button` keeps `variant="secondary"`; the bottom-of-page
  "Have an invite code?" control becomes the only `variant="primary"` button on the screen
  (previously both used the implicit default `variant="primary"`). `HOME_TEST_IDS` unchanged.

### `IntervalBar` (new, `core/packages/arena-web/src/components/IntervalBar.tsx`)
- **Purpose:** renders the point/lower/upper `WinShare` as a horizontal bar with a marker, always
  beside the existing text numbers, never replacing them.
- **Interfaces:**
  ```ts
  export interface IntervalBarProps {
    readonly point: WinShare;
    readonly lower: WinShare;
    readonly upper: WinShare;
    readonly reducedMotion: boolean;
  }
  export function shareToPercent(share: WinShare): number; // pure, clamped [0, 100]
  export function IntervalBar(props: IntervalBarProps): JSX.Element;
  ```
- **Dependencies:** `WinShare` type from `@poppy/engine/browser` (already imported by
  `VerdictBlock`).
- **Reuses:** the existing `hairline`/`ink`/`poppy` tokens for the track/fill; animates with the
  existing `--duration-base`/`--ease-out` tokens only when `reducedMotion` is false, using
  `transform: scaleX()` (transform-only, per design.md performance rule); when `reducedMotion` is
  true it renders already at its final `scaleX` with no transition class.
- Mounted inside `VerdictBlock`, directly after the existing `verdict-interval` text paragraph;
  `VerdictBlock` reads `reducedMotion` via the existing `prefersReducedMotion()` helper from
  `lib/reducedMotion.ts` (already used by `ArenaRoot`), called once per mount - no new global
  state.
- Animate-once-per-data guarantee (Requirement 5.4): the bar's CSS transition is keyed off a
  `data-share-key={`${point.numerator}/${point.denominator}`}` value; React only re-triggers a CSS
  transition when a *new* element mounts or a transitioned property actually changes value, so for
  unchanged data on re-render there is nothing to animate - this needs no extra state, only that
  the component stays a pure function of its props (no internal "has it animated" flag that could
  drift from the data).

### `BloomFooter` (new, `core/packages/arena-web/src/components/BloomFooter.tsx`)
- **Purpose:** replaces `ArenaRoot`'s plain `<footer><span>poppy</span></footer>`.
- **Interfaces:** `export function BloomFooter(): JSX.Element`.
- **Reuses:** the `heading` utility class and `--text-display` token already defined in
  `theme.css`, lowercase text (no `text-transform: uppercase` override needed since the heading
  utility's uppercase rule is countered with an explicit `lowercase` Tailwind class, satisfying
  both the heading utility reuse and the brand rule that "poppy" is always lowercase).
- No animation added in this pass (see Assumption in requirements.md); the component is styling
  only, so Requirement 4.2/4.3 are satisfied by construction (nothing to disable under reduced
  motion because nothing animates).

### `GhostMark` (new, `core/packages/arena-web/src/components/GhostMark.tsx`, extracted)
- **Purpose:** the existing inline ghost SVG from `ErrorPanel`, extracted so `HomeScreen`'s and
  `VerdictScreen`'s empty states can reuse it.
- **Interfaces:** `export function GhostMark({ testId }: { readonly testId: string }): JSX.Element`.
- **Reuses:** the exact `GHOST_SVG`/`GHOST_SRC` markup and token colors already in `ErrorPanel.tsx`,
  moved verbatim; `ErrorPanel` imports `GhostMark` and passes `ERROR_PANEL_TEST_IDS.ghost`, so its
  existing tests (asserting `data-testid="error-panel-ghost"`, `alt=""`, `aria-hidden="true"`,
  and that removing it leaves the message/retry intact) keep passing unchanged.
- `HomeScreen`'s empty block and `VerdictScreen`'s empty block each render
  `<GhostMark testId="home-empty-ghost" />` / `<GhostMark testId="verdict-empty-ghost" />` next to
  the existing "Lights out" text, decorative only.

### `OutputPane` / `VoteScreen` changes
- `VOTE_LABELS.left`/`right`/`tie` become `'Left (1)'`, `'Right (2)'`, `'T'`. The existing `kbd`
  hints next to each button (`1`, `2`, `T`) are left exactly as they are - the brief only asks to
  change the pane/legend labels, not to remove the existing keyboard hints, and a duplicated "T"
  between the label and the hint is redundant but not incorrect. `vote-option-a`/`vote-option-b`
  test ids and the `OutputPane` `testId` prop values are unchanged.
- `OutputPane`'s iframe gets a new height class: `h-96 desktop:h-[70vh]` (desktop ≥768px, matching
  `--breakpoint-desktop`), replacing the flat `h-96`, and `overflow-auto` behavior for scrolling is
  already native to `iframe` content (the iframe's own document scrolls internally by default;
  nothing extra is needed for Requirement 6.3 beyond the fixed height forcing internal scroll).
  `pre` (text kind) height is untouched - Requirement 6.2/6.3 are HTML-kind only per their wording.

## Data Models

No new persisted data model. One new transient view type:

```ts
// core/packages/arena-web/src/lib/statusLine.ts
export interface StatusLineText {
  readonly spendText: string; // e.g. "$3.42 of $50.00" or "spend not yet measured"
  readonly runsText: string;  // e.g. "128 runs completed" or "runs not yet measured"
}
```

## Error Handling

### Error Scenario 1: `GET /v1/status` fails or is pending
- **Handling:** `HomeScreen` renders the existing `ErrorPanel` (error case) or the existing
  "Loading" status text (pending case), exactly mirroring the existing arena-list error/pending
  branches already in the file.
- **User Impact:** the status line is replaced by a retry control or a loading note; no
  fabricated number is ever shown (Requirement 2.4).

### Error Scenario 2: Verdict has no as-of time
- **Handling:** `verdictAsOf()` already returns `null`; `VerdictBlock` already renders nothing for
  `asOf === null`. No change in behavior, only confirmed by a new test (Requirement 5.2).
- **User Impact:** none - the interval bar and existing numbers render; the as-of line is simply
  absent, never a blank or a zero date.

### Error Scenario 3: Round not complete
- **Handling:** unchanged existing path (`VerdictDetail`'s 404 branch rendering
  `VERDICT_NOT_COMPLETE_TEXT`); `IntervalBar` is never reached because `VerdictBlock` is never
  rendered on that branch.
- **User Impact:** unchanged "not enough votes yet" message.

## Correctness Properties

### Property 1: Gutter choice is a total, threshold-correct function of viewport width

For any integer width `w >= 0`, `gutterFor(w)` returns `'--grid-gutter-mobile'` when
`w < DESKTOP_BREAKPOINT_PX` and `'--grid-gutter-desktop'` otherwise, with no third value and no
exception. (Feature: ui-polish, Property 1)

**Validates: Requirements 1.3**

### Property 2: `formatStatusLine` never fabricates a number

For any contract-valid `StatusResponse` (generated then parsed by `GetV1Status200Response`), if
`modelBudget.usedUsd` is `null` then `spendText` contains no numeral and reads the "not yet
measured" text; if it is a number then `spendText` contains exactly that number (to 2 decimal
places) and `capUsd`'s. The same holds for `runsCompleted.count` and `runsText`. (Feature:
ui-polish, Property 2)

**Validates: Requirements 2.2, 2.3**

### Property 3: Row numbering is sequential, 1-based, and zero-padded to at least 2 digits

For any arena list of length `n` (`0 <= n <= 500`), the rendered row labels are exactly
`['01', '02', ..., padStart(n)]` in list order, with no gap, repeat, or off-by-one. (Feature:
ui-polish, Property 3)

**Validates: Requirements 2.5**

### Property 4: Exactly one primary-variant control renders regardless of arena list length or error/pending state

For any arena list length `0 <= n <= 50` and any of the three query states (pending, error,
success), the rendered `HomeScreen` contains exactly one element with `data-variant="primary"`.
(Feature: ui-polish, Property 4)

**Validates: Requirements 2.6**

### Property 5: `shareToPercent` is total and bounded

For any `WinShare` with `0 <= numerator <= denominator` and `denominator > 0`,
`shareToPercent(share)` returns a finite number in `[0, 100]`, and
`shareToPercent({ numerator: n, denominator: d })` equals `(n / d) * 100` exactly when that value
is already within `[0, 100]`. (Feature: ui-polish, Property 5)

**Validates: Requirements 5.1**

### Property 6: Identical `WinShare` triples render an identical `data-share-key` and identical bar width across two independent renders

For any two renders of `IntervalBar` with structurally equal `point`/`lower`/`upper` props, the
rendered `data-share-key` attribute and computed inline width/transform are byte-identical, so a
re-render with unchanged data has nothing new to transition. (Feature: ui-polish, Property 6)

**Validates: Requirements 5.4**

### Prework notes

- Requirement 1.3 (content capped at max-width, correct gutter by breakpoint) is a pure function
  mirroring `layoutFor`, testable across the full domain of widths → Property 1.
- Requirements 2.2/2.3 (status line formatting, including null fields) are pure over arbitrary
  valid `StatusResponse` fixtures parsed by the contract's Zod schema → Property 2.
- Requirement 2.5 (numbered index rows) is a pure function from list length/index to a zero-padded
  label, total over all realistic arena counts → Property 3.
- Requirement 2.6 (exactly one primary action per screen) holds over arbitrary arena list length,
  including zero, and every query state → Property 4.
- Requirements 5.1/5.4 (interval bar geometry and animate-once-per-data) need a total, clamped
  percentage function (Property 5) and a structural idempotence guarantee for unchanged data
  (Property 6).
- Requirement 6.1 (pane labels and test ids) takes an opaque caller-supplied label string, so it
  collapses to an example test rather than a property; covered in Testing Strategy, not here.

## Testing Strategy

### Unit Testing
- `formatStatusLine`: null-field branch, non-null branch, both-null branch (example tests
  alongside Property 2).
- `PageFrame`: renders children, applies the capped-width class, no duplicate padding when a
  child already has its own `section` padding (snapshot of class list).
- Focus CSS: a jsdom test asserting the heading element's class list contains `outline-none` and
  `focus-visible:outline-poppy` (string-level, since jsdom cannot evaluate `:focus-visible`
  itself) - mirrors the existing pattern of asserting Tailwind class strings used throughout the
  package.
- `IntervalBar`: renders the bar plus confirms the existing text interval/n siblings are still
  present (never color-alone); reduced-motion prop removes the transition class.
- `BloomFooter`: renders lowercase "poppy", no `<img>`/external `src`.
- `GhostMark` extraction: `ErrorPanel`'s existing ghost tests still pass unchanged;
  `HomeScreen`/`VerdictScreen` empty states render a `GhostMark` alongside unchanged "Lights out"
  text.
- `OutputPane`/`VoteScreen`: updated literal-string assertions for "Left (1)"/"Right (2)"/"T";
  desktop height class present; `vote-option-a`/`vote-option-b` ids unchanged.
- Row numbering and one-primary-action: example tests for `n = 0`, `n = 1`, `n = 3` alongside
  Properties 3 and 4.

### Integration Testing
- `HomeScreen` with a mocked `useStatus` success/error/pending response, verifying the status
  line, `ErrorPanel`, and loading text branches render correctly end to end (mirrors the existing
  `useArenas` mocking pattern in `home.test.tsx`).
- `VerdictScreen` detail flow: not-complete path still shows no `IntervalBar`; complete path shows
  `IntervalBar` beside the existing interval/n text and, when `verdictAsOf` is non-null in a test
  double, the as-of line too.

### End-to-End Testing
No new Playwright flows in this pass (out of scope per the founder's task-count target); the
existing `vote-ui` Playwright specs (`counted.spec.ts`, `deployed.spec.ts`, task 14/15 of that
spec) continue to cover axe scans of Home, Join, Vote, and Verdict and will pick up the new markup
automatically since they query by existing test ids and visible roles, not by the changed class
names.
