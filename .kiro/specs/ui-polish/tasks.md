# Implementation Plan: ui-polish

## Overview

Language is TypeScript (strict). Each task is one commit and leaves typecheck, lint and test
green. Tests are written in the same task as the code they test. Property tests use fast-check
with `numRuns` of at least 100 and are titled `Feature: ui-polish, Property N`. No new dependency
is added; every piece reuses `@poppy/ui`, `@tanstack/react-router`, `@tanstack/react-query`,
`class-variance-authority` and `@radix-ui/react-slot`, all already pinned. If any task finds it
needs a new dependency, it stops and flags the founder instead of adding one.

All component and hook code goes in `core/packages/arena-web/src` or `core/packages/ui/src` and
contains no app name. Neither app's files are edited.

## Task Dependency Graph

```
1 (page frame)
2 (focus fix)
3 (landing frame) -> depends on 1 (PageFrame mounted in ArenaRoot) for the sticky band context
4 (bloom footer) -> depends on 1 (ArenaRoot already touched)
5 (interval bar) -> independent, touches VerdictBlock only
6 (vote panes) -> independent, touches VoteScreen/OutputPane only
7 (ghost mark) -> independent, touches ErrorPanel/HomeScreen/VerdictScreen
```

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "2"] },
    { "id": 1, "tasks": ["3", "4", "5", "6", "7"] }
  ]
}
```

Tasks 1 and 2 touch `ArenaRoot.tsx`/shared screens first and should land before 3 and 4 to avoid
merge overlap. Tasks 5, 6 and 7 touch disjoint files and have no ordering dependency on each
other or on 3/4 beyond normal commit sequencing.

## Notes

- Every task's commit leaves `typecheck`, `lint` and `test` green in both
  `core/packages/arena-web` and `core/packages/ui`, per the existing scripts in each
  `package.json`.
- No task adds a dependency; each reuses `@poppy/ui` tokens/utilities and already-pinned
  packages.
- No task touches `core/packages/contract`, any server package, or the Testid_Contract's test id
  lists in `core/packages/arena-web/testids.ts`.

## Tasks

- [x] 1. Add page frame CSS and `PageFrame` component
  - In `core/packages/ui/src/theme.css`, add `html, body { background-color: var(--color-paper); height: 100%; min-height: 100%; }` so the paper color fills the viewport under short content.
  - Create `core/packages/ui/src/lib/gutter.ts` exporting `gutterFor(widthPx: number): '--grid-gutter-mobile' | '--grid-gutter-desktop'`, a pure function using the existing `--breakpoint-desktop` value (reuse the parsing pattern already in `core/packages/arena-web/src/lib/layout.ts`'s `DESKTOP_BREAKPOINT_PX`, re-exported or duplicated as a small constant local to `@poppy/ui` so `@poppy/ui` does not depend on `@poppy/arena-web`).
  - Create `core/packages/ui/src/components/page-frame.tsx` exporting `PageFrame({ children })`, a `div` capped at `max-w-(--content-max-width)`, centered with `mx-auto`, with side padding `px-(--grid-gutter-mobile) desktop:px-(--grid-gutter-desktop)`.
  - Export `PageFrame` and `gutterFor` from `core/packages/ui/src/index.ts`.
  - In `core/packages/arena-web/src/components/ArenaRoot.tsx`, wrap `<Outlet />` in `<PageFrame>`.
  - Property test (tag "Feature: ui-polish, Property 1"): **Property 1: gutter choice is a total, threshold-correct function of viewport width**, for integer widths `0 <= w <= 4000`.
  - Unit tests: `PageFrame` renders its children unchanged; `ArenaRoot` still renders `data-testid="arena-root"` and the existing footer text.
  - Commit: `feat(ui): add page frame and viewport-filling background`
  - _Requirements: 1.1, 1.3, 1.4_
  - _Properties: 1_

- [x] 2. Fix heading and interactive focus to be mouse-safe and keyboard-visible
  - In `core/packages/arena-web/src/screens/HomeScreen.tsx`, `VerdictScreen.tsx`, `VoteScreen.tsx` and `JoinScreen.tsx`, add `outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-poppy` to each `h1` that receives programmatic focus via `useHeadingFocus`, replacing reliance on the browser default focus ring.
  - Confirm (and adjust if needed) that every existing interactive focus class in these files and in `core/packages/ui/src/components/button.tsx` uses `focus-visible:*` only, never a plain `focus:*` outline utility, so a mouse click never paints a ring.
  - Unit tests: each heading's `className` string contains `outline-none` and `focus-visible:outline-poppy`; a regression test asserting no component in scope uses a bare `focus:outline` Tailwind class (simple string search across the four files' rendered class lists captured in existing snapshots/tests).
  - Commit: `fix(arena-web): make heading focus mouse-safe and keyboard-visible`
  - _Requirements: 3.1, 3.2, 3.3_

- [x] 3. Add `useStatus` hook and landing frame on Home
  - Create `core/packages/arena-web/src/hooks/useStatus.ts` wrapping the generated `useGetV1Status` one-to-one with the existing `unwrap` helper, mirroring `useArenas.ts`.
  - Create `core/packages/arena-web/src/lib/statusLine.ts` exporting `formatStatusLine(status: StatusResponse): { spendText: string; runsText: string }`, reading `modelBudget.usedUsd`/`capUsd` and `runsCompleted.count`, rendering "not yet measured" text for a `null` field and never a fabricated number.
  - Update `HomeScreen.tsx`: wrap the wordmark and status line in a `sticky top-0` band; replace the static `config.statusLine` text with `useStatus()` run through `formatStatusLine`, with the existing `ErrorPanel`/loading-text branches reused for the error/pending cases; prefix each arena row with a zero-padded index label (`01`, `02`, ...) in a `label` span; change the row divider to a 3px rule (`border-b-[3px]`); make the bottom "Have an invite code?" control the screen's only `variant="primary"` button, and the per-row "Join" control `variant="secondary"` (already is).
  - Export `useStatus` and `formatStatusLine` from the arena-web barrel.
  - Property tests (tag each "Feature: ui-polish, Property N"):
    - **Property 2: `formatStatusLine` never fabricates a number**, across contract-valid `StatusResponse` fixtures parsed by `GetV1Status200Response` first.
    - **Property 3: row numbering is sequential, 1-based, and zero-padded**, for arena list lengths `0 <= n <= 500`.
    - **Property 4: exactly one primary-variant control renders**, for arena list lengths `0 <= n <= 50` across pending/error/success states.
  - Unit tests: status line shows `ErrorPanel` on a failed `useStatus` query and no number text; sticky band contains the lowercase wordmark text "poppy".
  - Commit: `feat(arena-web): add live status line and numbered landing frame`
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6_
  - _Properties: 2, 3, 4_

- [x] 4. Add `BloomFooter` and mount it in `ArenaRoot`
  - Create `core/packages/arena-web/src/components/BloomFooter.tsx` exporting `BloomFooter()`, rendering lowercase "poppy" at `text-display` size using the existing `heading` utility class plus an explicit `lowercase` class, no image, no external asset, no animation.
  - Replace the plain `<footer><span>poppy</span></footer>` markup in `ArenaRoot.tsx` with `<footer><BloomFooter /></footer>`.
  - Export `BloomFooter` from the arena-web barrel.
  - Unit tests: renders the text "poppy" exactly in lowercase; contains no `<img>` element and no external `src`/`href`; renders identically whether or not the `ArenaRoot` reduced-motion class is present (no animation to disable).
  - Commit: `feat(arena-web): add bloom wordmark footer`
  - _Requirements: 4.1, 4.2, 4.3_

- [x] 5. Add `IntervalBar` to the verdict detail
  - Create `core/packages/arena-web/src/components/IntervalBar.tsx` exporting `shareToPercent(share: WinShare): number` (pure, clamped to `[0, 100]`) and `IntervalBar({ point, lower, upper, reducedMotion })`, a track-and-fill bar using `hairline`/`poppy` tokens, a `data-share-key` attribute derived from `point`, and a CSS transition using `--duration-base`/`--ease-out` that is omitted entirely when `reducedMotion` is true.
  - In `core/packages/arena-web/src/components/VerdictBlock.tsx`, render `<IntervalBar>` directly after the existing `verdict-interval` paragraph, passing `reducedMotion={prefersReducedMotion()}` (imported from `lib/reducedMotion.ts`), and keep every existing text element (`verdict-label`, `verdict-interval`, `verdict-n`, `verdict-as-of`) unchanged so no signal is color-alone.
  - Export `IntervalBar` and `shareToPercent` from the arena-web barrel.
  - Property tests (tag each "Feature: ui-polish, Property N"):
    - **Property 5: `shareToPercent` is total and bounded**, for `WinShare` values with `0 <= numerator <= denominator` and `denominator > 0`.
    - **Property 6: identical `WinShare` triples render an identical `data-share-key` and bar width across two renders**, for arbitrary structurally-equal prop pairs.
  - Unit tests: not-complete verdict path renders no `IntervalBar` (existing "not enough votes yet" text only); a verdict with `verdictAsOf` returning `null` renders the bar and the existing numbers with no as-of line; `reducedMotion={true}` renders with no transition class.
  - Commit: `feat(arena-web): add interval bar to verdict detail`
  - _Requirements: 5.1, 5.2, 5.3, 5.4_
  - _Properties: 5, 6_

- [x] 6. Relabel vote panes and grow the HTML pane on desktop
  - In `core/packages/arena-web/src/screens/VoteScreen.tsx`, change `VOTE_LABELS.left` to `'Left (1)'`, `VOTE_LABELS.right` to `'Right (2)'`, and `VOTE_LABELS.tie` to `'T'`. Leave `vote-option-a`/`vote-option-b` test ids, the `kbd` hints and every other label untouched.
  - In `core/packages/arena-web/src/components/OutputPane.tsx`, change the iframe's height class from `h-96` to `h-96 desktop:h-[70vh]` so the HTML pane is at least 70% of the viewport height at or above the desktop breakpoint; leave the `pre` (text-kind) height untouched.
  - Update the existing literal-string assertions in `core/packages/arena-web/test/outputPane.test.tsx`, `outputPane.property.test.tsx`, `vote.test.tsx` and `vote.property.test.tsx` that assert `'Option A'`/`'Option B'` text to assert `'Left (1)'`/`'Right (2)'` instead; test ids in those files stay as `vote-option-a`/`vote-option-b`.
  - Unit tests: new assertions above, plus a test confirming the desktop height class is present on the `html`-kind iframe and absent (unchanged `h-96` only) effect does not apply to `text`-kind panes.
  - Commit: `feat(arena-web): relabel vote panes and grow the html pane on desktop`
  - _Requirements: 6.1, 6.2, 6.3, 6.4_

- [x] 7. Extract `GhostMark` and reuse it in empty states
  - Create `core/packages/arena-web/src/components/GhostMark.tsx` exporting `GhostMark({ testId }: { readonly testId: string })`, moving the exact `GHOST_SVG`/`GHOST_SRC` markup and token colors out of `ErrorPanel.tsx` verbatim.
  - Update `ErrorPanel.tsx` to render `<GhostMark testId={ERROR_PANEL_TEST_IDS.ghost} />` in place of its inline `<img>`, keeping every existing test id, `alt`, and `aria-hidden` behavior identical.
  - In `HomeScreen.tsx`'s empty-list block and `VerdictScreen.tsx`'s empty-list block, render `<GhostMark testId="home-empty-ghost" />` / `<GhostMark testId="verdict-empty-ghost" />` next to the existing "Lights out" text, decorative only.
  - Export `GhostMark` from the arena-web barrel.
  - Unit tests: existing `ErrorPanel` ghost tests (ghost present with `alt=""`/`aria-hidden="true"`, removable without affecting message/retry) still pass unchanged; Home and Verdict empty states render their new `GhostMark` alongside unchanged "Lights out" and "Trick or treat?" text (regression check for Requirement 7.1/7.2).
  - Commit: `refactor(arena-web): extract shared ghost mark for empty states`
  - _Requirements: 7.1, 7.2, 7.3_
