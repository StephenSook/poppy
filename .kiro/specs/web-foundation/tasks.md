# Implementation Plan: web-foundation

## Overview

Front-end foundation only: workspace and pinned toolchain, the repo check scripts, the shared UI kit, the Testid_Contract, the generated API client (hooks and Zod schemas), two thin app shells, and CI gates. No back end, no database, no model calls and no mock data.

Rules for every task:

- Each leaf task is one commit. Its own example tests and its own property test (where it has one) are part of that same commit. Stage named paths only (`git add <path>`), never `git add -A` or `git add .`. Commit only after the task's own tests pass and `pnpm typecheck`, `pnpm lint`, `pnpm test` and (once it exists) `pnpm build` are green. After the commit, show `git show --stat HEAD`. Never push, amend, rebase or squash.
- A task that changes `package.json` files also stages `pnpm-lock.yaml` in the same commit.
- Every property test uses fast-check with `numRuns` of at least 100, and its title starts with `Feature: web-foundation, Property <N>` where `<N>` is the number in design.md (Properties 1 to 13).
- Every task is required. There are no optional tasks.
- The repo check scripts live in `core/packages/checks` (`@poppy/checks`). There is no `core/scripts` folder and no `@poppy/scripts` package. The existing `core/packages/*` glob in `pnpm-workspace.yaml` already covers the new package, so that file is not edited.
- Any dependency not in the design's pinned table is not added without asking. The pinned table includes the four approved shadcn helpers (`@radix-ui/react-slot` 1.5.0, `class-variance-authority` 0.7.1, `clsx` 2.1.1, `tailwind-merge` 3.7.0) and `zod` 4.6.7 for the api-client.
- Source stays erasable-syntax only: no parameter properties, no enums, no value namespaces.
- The api-client never imports `@poppy/contract` at runtime. Tests may import it from a devDependency, for fixtures only.
- This spec adds no secret scanner. gitleaks already scans the full history before every push.
- No em dashes, en dashes or curly quotes in any file or commit message.

## Tasks

- [ ] 1. Workspace and checks package
  - [x] 1.1 Add the Turborepo build task, a root build script and the shared tsconfig base
    - Add `"build": { "dependsOn": ["^build"], "outputs": ["dist/**"] }` to `turbo.json` and `"build": "turbo run build"` to the root `package.json`.
    - Create `core/tsconfig.base.json` with the exact compiler options in design.md. Existing packages are not changed.
    - Test: `pnpm build` exits 0 with no package defining build yet; `tsc --showConfig -p core/tsconfig.base.json` shows `strict` and `erasableSyntaxOnly` true (the permanent test arrives in 1.2); `pnpm typecheck`, `pnpm lint`, `pnpm test` stay green.
    - Commit: `build(workspace): add turbo build task and shared strict tsconfig base`
    - _Requirements: 1.1, 1.3, 1.5, 1.6, 1.10_
  - [x] 1.2 Create the checks package with its tsconfig flag test and the .env.example test
    - Create `core/packages/checks` (`@poppy/checks`): `package.json`, `tsconfig.json` extending `../../tsconfig.base.json` with `erasableSyntaxOnly: true` stated explicitly, `eslint.config.js`, Vitest, fast-check, `@types/node`, with the same dev dependency ranges the contract package already uses; scripts `typecheck`, `lint`, `test`, `build` (`tsc --noEmit`). Follow the contract package's script loading pattern for CLI entries.
    - Add `src/assertStrictErasable.ts` (resolves a tsconfig with the TypeScript API and asserts `strict` and `erasableSyntaxOnly` are true; reused by later package tasks) and `src/envExample.ts` (`checkEnvExample(text)` returns the line number of any line that is not blank, a comment, or `NAME=` with an empty value).
    - Tests: `test/tsconfig-flags.test.ts` runs `assertStrictErasable` on `core/tsconfig.base.json` and on this package; `test/env-example.test.ts` accepts the real `.env.example` (read from the repo root) and rejects a planted `KEY=value` line with its line number.
    - Commit: `feat(checks): add checks package with tsconfig flag and env example tests`
    - _Requirements: 1.1, 1.3, 1.4, 1.10, 1.11, 9.5_
  - [ ] 1.3 Add the pinned-version validator, its property test and the check:versions script
    - `src/pinnedVersions.ts`: the table from design.md as a typed literal (package, version, owning manifests) and pure `validatePinnedVersion(packageName, declared)` that rejects any range operator (`^ ~ > < *`, `x` case-insensitive) and any non-exact version and names the package, plus `comparePinnedVersions` returning a failure that names package, declared version and installed version.
    - `src/cli/check-pinned-versions.ts` and root script `check:versions`: for each table row whose owning manifest exists, check the declared string, then read `node_modules/<pkg>/package.json` for the installed version, print failures and exit non-zero. Manifests that do not exist yet are skipped (later tasks add them and are covered from then on). jsdom and `@testing-library/react` are only allowed in the packages the table names.
    - Tests: example tests (exact versions accepted; `^1.0.0`, `~1`, `>=1`, `1.x`, `*`, empty rejected; mismatch message names package, declared and installed); an integration test on a temp tree (good manifest exits 0, `^` exits non-zero naming the package, installed-version mismatch exits non-zero naming all three); `pnpm check:versions` passes on the real repo.
    - **Property 1: Pinned-version validator rejects any range operator.** Tag `Feature: web-foundation, Property 1`, `numRuns` at least 100.
    - **Validates: Requirements 1.2, 1.7**
    - Commit: `feat(checks): add pinned-version validator and check script`
    - _Requirements: 1.2, 1.7, 8.6, 8.7_
  - [ ] 1.4 Add the app-name scanner, its property test and the check:app-names script
    - `src/scanBannedWords.ts`: pure `scanBannedWords(path, text, words)` returning `{ file, line, word }` for each whole-word occurrence of `design-arena` and `writing-arena`. Before writing it, read `docs/text-scan/app-words.json` and any existing scan script. If an existing scan already covers the two words, reuse its word list and record in the commit body how this scanner relates to it; do not keep two diverging lists.
    - `src/cli/check-no-app-names.ts` and root script `check:app-names`: walks tracked files under `core/` (excluding `node_modules`), exits non-zero and lists file and line.
    - Tests: example tests (both words found with line numbers, words broken by a word boundary ignored); an integration test on a temp tree with a planted word fails; `pnpm check:app-names` passes on the real `core/`. If the real `core/` already contains either word, stop and ask rather than editing unrelated files.
    - **Property 2: App-name / banned-word scanner finds every occurrence.** Tag `Feature: web-foundation, Property 2`, `numRuns` at least 100.
    - **Validates: Requirements 1.8, 7.18**
    - Commit: `feat(checks): add app-name scanner and check script`
    - _Requirements: 1.8, 7.18, 8.6, 8.7_

- [ ] 2. Steering update
  - [ ] 2.1 Edit tech.md for the no-mocks client decision
    - In `.kiro/steering/tech.md`, change the line `- Clients are generated with Orval, with MSW mocks.` to say that clients are generated with Orval with no mocks, and that test fixtures parse with the contract's Zod schemas. Touch no other line and no other file in this commit.
    - Test: `git diff` shows exactly one changed line in one file; `pnpm check:app-names` still passes.
    - Commit: `docs(steering): clients generated with no mocks, fixtures parse with Zod`
    - _Requirements: 6.15, 6.5, 6.6, 6.7_

- [ ] 3. Checkpoint - Ensure all tests pass
  - Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, `pnpm check:versions`, `pnpm check:app-names`. Ensure all tests pass, ask the user if questions arise.

- [ ] 4. UI kit (core/packages/ui)
  - [ ] 4.1 Create the ui package with the Tailwind theme and typed tokens
    - `core/packages/ui` (`@poppy/ui`): `package.json` with exact pins (react and react-dom 19.3.1, tailwindcss 4.3.5, lucide-react 1.71.0; dev: `@testing-library/react` 16.3.3, jsdom 31.0.0, plus the repo's existing vitest, fast-check, eslint, typescript ranges), `tsconfig.json` extending the base with `jsx: react-jsx`, DOM lib and `erasableSyntaxOnly: true` stated explicitly, `eslint.config.js`, Vitest with jsdom, scripts `typecheck`, `lint`, `test`.
    - `src/theme.css` with the full `@theme` block from design.md (seven colors only, fonts, type scale, tracking, grid, radius, motion, 768px breakpoint, heading uppercase and label utilities) and `src/tokens.ts` mirroring the values.
    - Tests: `assertStrictErasable` on the package tsconfig; a unit test parses `theme.css` and asserts every literal value required by Requirements 2.1 to 2.7, exactly seven `--color-*` entries, and that each `tokens.ts` value string-matches its `@theme` declaration (2.8, exhaustive over the finite table); `pnpm check:versions` now covers this manifest and passes.
    - Commit: `feat(ui): add ui package with tailwind v4 theme and typed tokens`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.10, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8_
  - [ ] 4.2 Add self-hosted fonts, OFL licenses and the reduced-motion layer
    - Add `@fontsource/schibsted-grotesk` 5.3.0 and `@fontsource/jetbrains-mono` 5.3.0. `src/fonts.css` imports the weights from design.md; `licenses/SIL-OFL-Schibsted-Grotesk.txt` and `licenses/SIL-OFL-JetBrains-Mono.txt` are copied from the installed packages.
    - `src/motion.css` per design.md: transform and opacity only, `.fade-transition` at 120ms under reduced motion, smooth scroll off under `prefers-reduced-motion: reduce`, one Still_Version per shipped animation.
    - Tests: the imports resolve to local files, no `http(s)://` font host appears in `fonts.css` or `theme.css`, `font-display: swap` is present in the imported face files, both license files exist and are non-empty, `--font-heading` and `--font-mono` end in generic sans-serif and monospace fallbacks; `motion.css` parses with every transition and keyframe property `transform` or `opacity`, the reduced-motion block disables smooth scroll and animation, page fade at most 120ms; the ui manifest and lockfile entries contain no WebGL, GSAP or three.js.
    - Commit: `feat(ui): add self-hosted fonts, OFL licenses and reduced-motion layer`
    - _Requirements: 2.9, 2.13, 4.1, 4.2, 4.3, 4.4, 4.5, 4.7_
  - [ ] 4.3 Add the color lint scanner, its property test and the lint:colors script
    - `src/lint/color-lint.ts`: pure `scanForDisallowedColors(filePath, text)` returning `{ file, line, value }` for hex, functional and named color literals, allowing only `var(--color-<token>)` for the seven tokens, and allowing the seven declarations inside `theme.css` only.
    - `scripts/lint-colors.ts` and ui script `lint:colors`: scans `.css`, `.ts`, `.tsx` under `core/packages/ui/src` and `core/packages/arena-web/src` (skipping a missing folder), prints `path:line: disallowed color "value"`, exits non-zero on findings.
    - Tests: example tests (each literal kind flagged with its line; a hex equal to a token written outside `theme.css` flagged; token variables pass); an integration test on a temp tree with a planted literal exits non-zero with the right output; `pnpm --filter @poppy/ui lint:colors` passes on the real tree.
    - **Property 3: Color lint flags every disallowed color and passes the seven tokens.** Tag `Feature: web-foundation, Property 3`, `numRuns` at least 100.
    - **Validates: Requirements 2.10**
    - Commit: `feat(ui): add color lint scanner and lint-colors script`
    - _Requirements: 2.10, 8.6, 8.7_
  - [ ] 4.4 Add contrast computation, the published pair list, check:contrast and useTextTokenPair
    - `src/contrast/contrast.ts` (WCAG relative luminance and ratio), `src/contrast/pairs.ts` (typed `TEXT_TOKEN_PAIRS`, ratios computed by a generation step and rounded to 2 decimals, `hairline` excluded by type, `(poppy, ink)` absent), `scripts/check-contrast.ts` (ui script `check:contrast`) failing on a ratio below 4.5, a published ratio that disagrees with the computed one, a missing pair, or `(poppy, ink)`, naming each.
    - `src/contrast/useTextTokenPair.ts`: looks the pair up in dev and test builds and throws naming the component and pair when absent or when it is `(poppy, ink)`; returns class names built from token utilities.
    - Tests: example tests (known ratios for ink/paper; the real list passes; a planted low pair, a missing pair and `(poppy, ink)` each fail naming the pair); jsdom render tests for a listed pair, an unlisted pair and the poppy-on-ink pair, each naming the component in the error.
    - **Property 4: Every published Text_Token_Pair meets 4.5:1, and the checker rejects any pair that doesn't.** Tag `Feature: web-foundation, Property 4`, `numRuns` at least 100.
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.5, 3.6**
    - Commit: `feat(ui): add contrast checker, published text pairs and pair helper`
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.8, 8.6, 8.7_
  - [ ] 4.5 Add the token-only shadcn Button and the ui public exports
    - Add the four approved helper packages at their exact versions and update the pinned table in `@poppy/checks` in the same commit. `src/components/button.tsx` plus the `cn` helper, styled only through theme tokens (colors via token utilities, radius `control`, durations from motion tokens), lucide icons only. Only components the app shells need are added.
    - `src/index.ts` exporting tokens, pairs, helper and components; package `exports` for `./theme.css`, `./fonts.css`, `./motion.css`; `build` script running `tsc --noEmit -p tsconfig.json` (the package is consumed as source).
    - Tests: jsdom render test for the button variants; a unit test scans component source and asserts zero hard-coded color, font family, font size, px radius or ms duration literals and that `lint:colors` stays clean; every text pair used appears in `TEXT_TOKEN_PAIRS`; a test imports every public export; `pnpm --filter @poppy/ui build`, `pnpm build` and `pnpm check:versions` exit 0.
    - Commit: `feat(ui): add token-only shadcn button and public exports`
    - _Requirements: 1.2, 1.3, 1.5, 2.11, 2.12, 3.4, 3.8_

- [ ] 5. arena-web: Arena_Config validator and Testid_Contract
  - [ ] 5.1 Create the arena-web package with ArenaConfig and its validator
    - `core/packages/arena-web` (`@poppy/arena-web`): `package.json` with `exports` for `src/index.ts`, tsconfig extending the base with `erasableSyntaxOnly: true`, eslint, Vitest, scripts `typecheck`, `lint`, `test`, `build` (`tsc --noEmit`). No React dependency.
    - `src/arenaConfig.ts`: `ArenaConfig` interface, `ArenaConfigError` (declared fields, no parameter properties, field `heading` or `statusLine`) and `validateArenaConfig` (non-empty after trim, heading at most 80, status line at most 160). `src/index.ts` re-exports it.
    - Tests: `assertStrictErasable` on the package tsconfig; example tests (valid pair passes; missing, empty, whitespace, 81-char heading and 161-char status line fail naming the field).
    - **Property 5: Arena_Config validator accepts exactly the valid range.** Tag `Feature: web-foundation, Property 5`, `numRuns` at least 100.
    - **Validates: Requirements 5.3, 5.11**
    - Commit: `feat(arena-web): add arena-web package and arena config validator`
    - _Requirements: 1.1, 1.3, 1.4, 1.10, 5.3, 5.11, 8.6, 8.7_
  - [ ] 5.2 Add the Testid_Contract lists, attribute helper and transition function
    - `core/packages/arena-web/testids.ts` (package root, re-exported from `src/index.ts`): the id and state lists from design.md (`as const`), derived union types, `surfaceAttrs(surface, state)` returning `{ 'data-testid', 'data-state' }` from the lists only, `VoterKind`, `RevealContext`, `ArenaEvent` and pure `transition(state, event)` implementing every row of the design's transition table and returning the prior state for any rejected or unlisted pair. Availability is read from the event only; a missing value is treated as false. Vote_Screen states are exactly `loading`, `pair-ready`, `submitting`, `recorded`, `seat-done`, `error`.
    - Tests: example tests (exact state list equality; no duplicate ids or states; no banned app name in the file using the scanner from 1.4; one test per transition table row, including `recorded` to `loading` on `NEXT_PAIR`, `error` to `loading` on `RETRY`, `loading` and `recorded` to `seat-done` on `SEAT_DONE`, counted `OPEN_REVEAL_LINK` from `recorded` rejected, practice reveal only with availability true, `reveal-shown` sticky, counted `NEXT_PAIR` from `reveal-shown` unchanged).
    - **Property 10: Reveal transition invariant.** Generates event sequences (repeated vote cycles, `NEXT_PAIR`, `RETRY`, `SEAT_DONE`, both voter kinds, arbitrary availability) and asserts clauses (a) to (e). Tag `Feature: web-foundation, Property 10`, `numRuns` at least 100.
    - **Validates: Requirements 7.7, 7.9, 7.10, 7.11, 7.12, 7.13, 7.14, 7.15, 7.16, 7.17, 7.19, 7.20, 7.21, 7.22, 7.23**
    - **Property 11: Every data-state value emitted is in its typed list.** Drives `surfaceAttrs` and `transition` outputs for generated states and events (no DOM needed in this package). Tag `Feature: web-foundation, Property 11`, `numRuns` at least 100.
    - **Validates: Requirements 7.1, 7.2, 7.3**
    - Commit: `feat(arena-web): add test id contract and reveal transition rules`
    - _Requirements: 7.1, 7.2, 7.3, 7.7, 7.8, 7.9, 7.10, 7.11, 7.12, 7.13, 7.14, 7.15, 7.16, 7.17, 7.18, 7.19, 7.20, 7.21, 7.22, 7.23, 8.6, 8.7_

- [ ] 6. Checkpoint - Ensure all tests pass
  - Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, `pnpm check:versions`, `pnpm check:app-names`, `pnpm --filter @poppy/ui lint:colors`, `pnpm --filter @poppy/ui check:contrast`. Ensure all tests pass, ask the user if questions arise.

- [ ] 7. API client (core/packages/api-client)
  - [ ] 7.1 Create the api-client package with URL helpers, configuration and the fetch mutator success path
    - `core/packages/api-client` (`@poppy/api-client`): exact pins `@tanstack/react-query` 5.107.1, `orval` 8.47.0 (dev), `prettier` 3.9.10 (dev); `@poppy/contract` as a `workspace:*` entry under `devDependencies` only (fixtures); existing vitest, fast-check, eslint, typescript ranges. tsconfig extends the base with `erasableSyntaxOnly: true`. ESLint ignores `src/generated`. Scripts `typecheck`, `lint`, `test`, `build` (`tsc --noEmit`).
    - `src/mutator/fetchMutator.ts`: `ApiConfigError`, `parseBaseUrl`, `joinUrl`, `configureApiClient` (resets then validates, leaves the client unconfigured on failure) and `poppyFetch` (throws `ApiConfigError` before any `fetch` when unconfigured, joins the URL, returns parsed JSON on success), exactly as in design.md. It imports nothing from `@poppy/contract`. The package hard-codes no host. `ErrorType` is declared here as `ApiConfigError` for now and widened in 7.4. Add `src/index.ts`.
    - Tests: `assertStrictErasable`; example tests with stubbed global `fetch` (base URL cases `/relative`, `ftp://host`, `file:///x`, `javascript:alert(1)`, query, credentials, empty, whitespace; the four `https://host/api` join forms all give `https://host/api/v1/health`; unconfigured call rejects with `ApiConfigError` and `fetch` is called zero times; a configured call hits the joined URL once; a failed reconfigure leaves the client unconfigured); `pnpm check:versions` passes.
    - **Property 12: URL joining yields exactly one separator.** Tag `Feature: web-foundation, Property 12`, `numRuns` at least 100.
    - **Validates: Requirements 6.18**
    - **Property 7: Invalid or missing base URL is rejected before any network call.** Stubbed `fetch` counted. Tag `Feature: web-foundation, Property 7`, `numRuns` at least 100.
    - **Validates: Requirements 6.4, 6.17, 6.20**
    - Commit: `feat(api-client): add api-client package, url helpers and fetch mutator`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.10, 6.3, 6.4, 6.17, 6.18, 6.20, 6.22, 8.6, 8.7_
  - [ ] 7.2 Add the Orval configs, the Prettier config and the regenerate script
    - `orval.config.ts` exactly as in design.md: a hooks output (react-query, fetch, `mock: false`, mutator `poppyFetch`) and a second output with `client: 'zod'` and `override.zod.version: 4`, both from `../contract/openapi.json`. `.prettierrc` scoped to the generated output. No `msw` or `faker` dependency.
    - `scripts/regenerate.ts` (script `generate:client`: `node --experimental-strip-types scripts/regenerate.ts`): mkdtemp a scratch dir, run both Orval outputs into it, run Prettier over it, then move files over `src/generated` with per-file atomic rename. On any failure (missing contract, invalid JSON, invalid OpenAPI, Orval error) print an error naming the problem, exit non-zero and move nothing. Accept optional contract and output paths so tests use temp copies.
    - Tests: the config has `mock: false`, no `msw` or `faker` key in `package.json`, a zod output with version 4, and input target `../contract/openapi.json`; missing contract and invalid JSON each exit non-zero with the problem named and leave a pre-filled output dir byte-identical.
    - **Property 9: Generator failure leaves existing client files untouched.** Failure modes: missing file, invalid JSON, schema-invalid OpenAPI, thrown generator error (injected). Tag `Feature: web-foundation, Property 9`, `numRuns` at least 100.
    - **Validates: Requirements 6.14**
    - Commit: `feat(api-client): add orval configs with no mocks and regenerate script`
    - _Requirements: 6.1, 6.5, 6.6, 6.8, 6.14, 8.6, 8.7_
  - [ ] 7.3 Generate and commit the client output with its shape and idempotence tests
    - Add `zod` 4.6.7 (exact, the version the contract uses) as a dependency and update the pinned table in `@poppy/checks`. Run `pnpm --filter @poppy/api-client generate:client` and commit `core/packages/api-client/src/generated` (hooks and Zod schemas, marked as generated, never hand edited), exported from `src/index.ts`.
    - First list the generated Zod exports and record in the commit body which export names hold the error-response (problem) schemas. If Orval 8.47.0 emits no schema for the `application/problem+json` error responses, or its zod output does not typecheck against zod 4.6.7, stop and tell the user. Do not hand-write a problem schema.
    - Tests: `test/generated.shape.test.ts` reads the real `openapi.json` and asserts exactly one hook and one fetch function per operation and none for absent operations, no hard-coded host or IP, no `msw` or `faker` import, every generated import is from `zod`, a mutator or a relative path (never `@poppy/contract`), and the generated-file header on each file; `test/idempotence.test.ts` runs the regenerate pipeline twice into temp dirs and asserts byte-identical files equal to the committed `src/generated`.
    - **Property 8: Client generation is idempotent.** Generates valid subsets and orderings of the shipped operations. Each run calls Orval, so set a long test timeout and keep generated documents small; `numRuns` stays at least 100. If one CI run of this test exceeds 5 minutes, tell the founder. Tag `Feature: web-foundation, Property 8`.
    - **Validates: Requirements 6.11**
    - Commit: `feat(api-client): add generated client and zod schemas from the contract`
    - _Requirements: 6.1, 6.2, 6.3, 6.5, 6.11, 6.12, 8.6, 8.7_
  - [ ] 7.4 Add problem+json error mapping with typed errors
    - `src/mutator/problemSchemas.ts` lists the generated problem schemas found in 7.3. In `fetchMutator.ts` add `ApiProblemError`, `ApiNonProblemError`, widen `ErrorType` to the union of the three classes (the generated files only reference it as a type, so regeneration produces no diff), and `readProblem` per design.md: the first generated problem schema that accepts the JSON body gives `ApiProblemError`; anything else gives `ApiNonProblemError` carrying only `status` and `contentType`.
    - Tests: example tests (fixtures live in the test file and are parsed with the contract's Zod schemas, imported from the devDependency, before use) for 422 `validation-error` keeping `errors`, 429 `rate-limited` keeping `retryAfterSeconds`, an unknown type giving `ApiNonProblemError`, an HTML 502 giving `ApiNonProblemError` with status 502, `text/html` and no `type`, `title`, `detail`, `instance` or `requestId` property, empty 503, JSON `{}` 500, `rate-limited` with `retryAfterSeconds: -1`, and every thrown value an instance of one of the three classes; `test/problem.types.test.ts` uses `expectTypeOf` for the `ApiProblemError['problem']` members (`type`, `title`, `status`, `detail`, `instance`, `requestId`) and the `ErrorType` union; regenerating the client leaves `src/generated` byte-identical.
    - **Property 13: Error bodies map to the right typed error.** Tag `Feature: web-foundation, Property 13`, `numRuns` at least 100.
    - **Validates: Requirements 6.13, 6.16, 6.19, 6.21**
    - Commit: `feat(api-client): map error responses to typed errors`
    - _Requirements: 6.7, 6.13, 6.16, 6.19, 6.20, 6.21, 8.6, 8.7_
  - [ ] 7.5 Add the drift check script and the planted-change test
    - `scripts/check-drift.ts` (script `check:drift`): runs the generator, then runs `git diff --exit-code` and `git status --porcelain` on `src/generated`, each as its own checked command with no pipe, non-zero on any added, modified or deleted file. Expose a pure `diffDirectories(a, b)` for tests.
    - Tests: `test/driftCheck.integration.test.ts` copies `core/packages/contract` and `core/packages/api-client` to a temp dir, plants a field in the temp `openapi.json`, regenerates there and asserts the diff against the original generated files is non-empty (never touches the real contract); a second case with no change gives an empty diff; `pnpm --filter @poppy/api-client check:drift` passes on the clean real tree.
    - Commit: `feat(api-client): add client drift check and planted-change test`
    - _Requirements: 6.9, 6.10, 8.5_
  - [ ] 7.6 Add the api-client dependency check and the no-mock scan
    - In `@poppy/checks`: `src/apiClientDeps.ts` and `src/cli/check-api-client-deps.ts` (root script `check:api-client-deps`) fail with a non-zero exit when `core/packages/api-client/package.json` lists `@poppy/contract` in `dependencies`, `peerDependencies` or `optionalDependencies`, or when any file under `core/packages/api-client/src` imports `@poppy/contract`, naming the file or the manifest field. `src/noMock.ts` with a test that scans `core/packages/api-client`, `apps/*` and `core/packages/ui` manifests and sources for `msw`, `faker`, mock flags, mock environment settings and local-data response replacement paths.
    - Tests: temp-tree examples (contract under `dependencies` fails naming the field; an import in `src/` fails naming the file; contract under `devDependencies` with an import only in `test/` passes; a planted `msw` import fails the no-mock scan); `pnpm check:api-client-deps` and the no-mock scan pass on the real repo.
    - Commit: `feat(checks): add api-client dependency check and no-mock scan`
    - _Requirements: 6.5, 6.6, 6.22, 6.23, 9.2, 9.3_

- [ ] 8. Checkpoint - Ensure all tests pass
  - Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, `pnpm check:versions`, `pnpm check:app-names`, `pnpm check:api-client-deps`, `pnpm --filter @poppy/api-client check:drift`. Ensure all tests pass, ask the user if questions arise.

- [ ] 9. App shells
  - [ ] 9.1 Create the design-arena shell: skeleton, Arena_Config and root route
    - `apps/design-arena/package.json` (a name that does not break the app-name rule for `core/`; exact pins for vite 8.3.7, react and react-dom 19.3.1, `@vitejs/plugin-react` 6.3.0, `@tanstack/react-router` 1.170.46, `@tanstack/react-query` 5.107.1, `@tailwindcss/vite` 4.3.5, `@testing-library/react` 16.3.3, jsdom 31.0.0; workspace deps on `@poppy/ui` and `@poppy/arena-web`), tsconfig with `erasableSyntaxOnly: true`, eslint with `no-restricted-imports` forbidding imports from the other app folder, `arena.config.ts` from design.md. The shell makes no API call, so it does not depend on the api-client.
    - `src/routes/__root.tsx` and the router (typed routes, exactly one route): one `h1` from `arenaConfig.heading`, one status element from `arenaConfig.statusLine`, footer wordmark as lowercase `poppy`, no debug panel, no counts, ratings, names, quotes or verdicts.
    - Tests: `assertStrictErasable`; a lint fixture importing from `apps/writing-arena` is rejected; `arena.config.ts` passes `validateArenaConfig`; jsdom assertions: exactly one heading and one status line, digits in the DOM text are only those in the config strings, no debug panel element or source, one route in the route tree; the one brand example test: every `/poppy/i` match in the rendered text of the root route is exactly `poppy`, so no case variant appears; `pnpm check:versions` passes.
    - Commit: `feat(design-arena): add app shell skeleton, arena config and root route`
    - _Requirements: 1.1, 1.2, 1.4, 1.9, 1.10, 5.1, 5.2, 5.3, 5.4, 5.5, 5.9, 9.1, 9.3_
  - [ ] 9.2 Add the design-arena entry, Vite build, localhost scanner and build output test
    - `index.html`, `src/main.tsx` (QueryClientProvider, RouterProvider, imports the `@poppy/ui` theme, fonts and motion CSS), `vite.config.ts` with the React and Tailwind plugins and a plugin that calls `validateArenaConfig` before `build` and `dev`, scripts `build` (`vite build`), `typecheck`, `lint`, `test`. No analytics script or dependency.
    - In `@poppy/checks`: `src/scanLocalhost.ts` (pure `scanForLocalhost(path, text)` finding `localhost` in any casing and `127.0.0.1`) and `src/cli/check-no-localhost.ts` with root script `check:no-localhost`, which scans every file under `apps/*/dist`, lists each offending file, and exits non-zero if no `dist` folder exists so it can never pass on an empty scan.
    - Tests: the plugin throws `ArenaConfigError` naming the field for an empty heading and a missing status line; `test/build.integration.test.ts` builds into a temp `outDir` and asserts `index.html` and static assets only, zero `localhost` or `127.0.0.1`, no analytics host strings, no debug panel strings, no test double or mock strings, and that a copy of the app with an empty heading fails the build non-zero naming the package; `check:no-localhost` integration tests on temp `dist` trees (clean passes, planted literal fails and lists the file, missing dist fails); `pnpm --filter ./apps/design-arena build`, `pnpm build` and `pnpm check:no-localhost` exit 0.
    - **Property 6: Localhost/127.0.0.1 build scanner finds every occurrence.** Tag `Feature: web-foundation, Property 6`, `numRuns` at least 100.
    - **Validates: Requirements 5.7**
    - Commit: `feat(design-arena): add entry, vite build and no-localhost check`
    - _Requirements: 1.3, 1.5, 1.6, 5.1, 5.6, 5.7, 5.8, 5.9, 5.11, 9.2, 8.6, 8.7_
  - [ ] 9.3 Create the writing-arena shell: skeleton, Arena_Config and root route
    - Same shape as 9.1 under `apps/writing-arena`, with its own `arena.config.ts` text (heading at most 80 and status line at most 160 characters, no vote counts or claims; the text states only what the app is).
    - Tests: the same assertions as 9.1, including the one brand example test, and the cross-import lint fixture (importing from `apps/design-arena` is rejected); `pnpm check:versions` passes.
    - Commit: `feat(writing-arena): add app shell skeleton, arena config and root route`
    - _Requirements: 1.1, 1.2, 1.4, 1.9, 1.10, 5.1, 5.2, 5.3, 5.4, 5.5, 5.9, 9.1, 9.3_
  - [ ] 9.4 Add the writing-arena entry, Vite build and build output test
    - Same as the entry, Vite and build parts of 9.2 for this app (the localhost scanner already exists).
    - Tests: plugin failure test; the build output test as in 9.2, plus an assertion that the two apps' `dist` folders are separate; `pnpm build` builds both shells to separate output folders and exits 0; `pnpm check:no-localhost` passes against both `dist` folders.
    - Commit: `feat(writing-arena): add entry, vite build and output test`
    - _Requirements: 1.3, 1.5, 1.6, 5.1, 5.6, 5.7, 5.8, 5.9, 5.11, 9.2_

- [ ] 10. Playwright checks
  - [ ] 10.1 Add the axe, cookie and reduced-motion checks for design-arena
    - Add `@playwright/test` 1.65.0 and `@axe-core/playwright` 4.14.0 (exact) to the app, `playwright.config.ts` (serves the built `dist` with `vite preview`, Chromium) and script `test:e2e`. Add `core/packages/ui/src/e2e/assertNoRunningAnimations.ts` (emulates `reducedMotion: 'reduce'`, waits up to 500ms, asserts `document.getAnimations().length === 0` in the page), exported as `@poppy/ui/e2e`.
    - `e2e/root.spec.ts`: axe scan with WCAG 2.2 AA tags reports zero violations; zero cookies after load; zero requests to any host other than the preview origin; one heading and one status line found by role, not by color or copy. `e2e/reduced-motion.spec.ts` uses the helper on the root route, and a second case injects a running animation into a throwaway page and asserts the helper fails, proving it can fail. Browser install is an environment step (`pnpm exec playwright install chromium`), not a repo task.
    - Test: `pnpm --filter ./apps/design-arena test:e2e` passes; `pnpm check:versions` passes.
    - Commit: `test(design-arena): add axe, no-analytics and reduced-motion playwright checks`
    - _Requirements: 3.9, 4.3, 4.4, 4.5, 4.6, 5.8, 5.10_
  - [ ] 10.2 Add the axe, cookie and reduced-motion checks for writing-arena
    - Same as 10.1 for `apps/writing-arena`, reusing the shared helper.
    - Test: `pnpm --filter ./apps/writing-arena test:e2e` passes.
    - Commit: `test(writing-arena): add axe, no-analytics and reduced-motion playwright checks`
    - _Requirements: 3.9, 4.3, 4.4, 4.5, 4.6, 5.8, 5.10_
  - [ ] 10.3 Add the no-literal-testid lint rule, wire it into both apps and add the root e2e script
    - `core/packages/arena-web/lint/no-literal-testid.ts`: flags a string literal passed to `getByTestId`, used in a `data-testid` or `data-state` selector string, or compared in a `data-state` assertion, unless it is a property access on a `testids.ts` export; also flags `toHaveCSS`, `toHaveText` and `getByText` in e2e specs (no color or copy assertions). Reports file and line. Exported as an ESLint plugin object.
    - Register it in each app's ESLint config for `e2e/**`, add a root script `test:e2e` (`turbo run test:e2e`) and a `test:e2e` task in `turbo.json` that depends on `build`.
    - Tests: `RuleTester` examples (literal reported with line, `VOTE_SCREEN_STATES[0]` style access accepted, the color and copy calls reported); a self-test fixture spec with a literal that the rule must catch; `pnpm lint` passes with the rule active on the real specs; `pnpm test:e2e` passes.
    - Commit: `feat(arena-web): add test id lint rule and root e2e script`
    - _Requirements: 7.4, 7.5, 7.6_

- [ ] 11. CI gates
  - [ ] 11.1 Add the workflow and property-discipline checks and the check gates in ci.yml
    - In `@poppy/checks`: `src/ciWorkflow.ts` and `src/cli/check-ci-workflow.ts` (root script `check:ci`) read `.github/workflows/ci.yml` as text and fail if `runs-on` is not `ubuntu-24.04`, if any `run:` command line has a pipe on its exit path (the `run: |` block marker is allowed), if the `pull_request` or `push` triggers are missing, or if a required step name is missing. `src/propertyDiscipline.ts` and `src/cli/check-property-tests.ts` (root script `check:properties`) scan this spec's test files for `fc.assert` calls and fail when `numRuns` is missing or below 100, when a title lacks the exact prefix `Feature: web-foundation, Property <N>`, when `<N>` repeats, or when a number from 1 to 13 is missing.
    - In `ci.yml`, add steps `Check pinned versions` (`pnpm check:versions`), `Check no app names under core` (`pnpm check:app-names`), `Check api-client does not use the contract at runtime` (`pnpm check:api-client-deps`), `Color lint` (`pnpm --filter @poppy/ui lint:colors`), `Contrast test` (`pnpm --filter @poppy/ui check:contrast`), `Check property test discipline` (`pnpm check:properties`) and `Check workflow` (`pnpm check:ci`). The checker's required step list covers the steps in the file after this commit and grows in 11.2 and 11.3.
    - Tests: example tests on planted workflow text (pipe, wrong runner, missing step, missing trigger) and planted test text (low `numRuns`, bad prefix, repeated number, missing number); the real `ci.yml` passes `pnpm check:ci`; `pnpm check:properties` passes on the real repo with Properties 1 to 13 each present exactly once.
    - Commit: `ci: add check gates and workflow structure checks`
    - _Requirements: 1.2, 1.7, 1.8, 2.10, 3.2, 3.3, 6.22, 6.23, 7.18, 8.1, 8.2, 8.3, 8.4, 8.6, 8.7_
  - [ ] 11.2 Add the Client_Drift_Check gate to ci.yml
    - Add step `Check api-client is current` running `pnpm --filter @poppy/api-client check:drift` (no pipe on any command). Add it to the checker's required list.
    - Test: `pnpm check:ci` and `pnpm --filter @poppy/api-client check:drift` pass locally.
    - Commit: `ci: add api-client drift gate`
    - _Requirements: 6.9, 8.2, 8.3, 8.5_
  - [ ] 11.3 Add the build, no-localhost and end-to-end gates to ci.yml
    - Add steps `Build app shells` (`pnpm build`, after `Test`), `Check no localhost in production builds` (`pnpm check:no-localhost`, after the build), `Install Playwright browser` (`pnpm exec playwright install --with-deps chromium`) and `End-to-end checks` (`pnpm test:e2e`, with its own `timeout-minutes` of at most 20). If the job's `timeout-minutes: 10` is too short, raise it to at most 20 in this same commit and say so in the commit body. Add the new step names to the checker's required list.
    - Test: `pnpm check:ci`, `pnpm build`, `pnpm check:no-localhost` and `pnpm test:e2e` pass locally.
    - Commit: `ci: add build, no-localhost and end-to-end gates`
    - _Requirements: 3.9, 5.7, 5.10, 8.1, 8.2, 8.3_

- [ ] 12. Final checkpoint - Ensure all tests pass
  - Run every gate from checkpoints 3, 6 and 8 plus `pnpm test:e2e`, `pnpm check:no-localhost`, `pnpm check:ci` and `pnpm check:properties`. Ensure all tests pass, ask the user if questions arise.

- [ ] 13. Evidence docs
  - [ ] 13.1 Write the record of what ran
    - Create `docs/web-foundation/what-ran.md` listing only what was actually run in tasks 1 to 12, with the exact commands and their observed exit codes copied from real runs in this session (not from the plan), the finding on Orval's zod output with zod 4.6.7 and the generated problem schema names recorded in 7.3, the departure from the old tech.md mock line, the maximum observed CI duration of the Property 8 test, and a separate section headed PLANNED for anything not run (for example reveal screens, the availability flag from the API spec per Assumption A7, and later-spec Playwright checks). No number or result that was not observed. No em dashes.
    - Test: `pnpm check:app-names` and `pnpm check:ci` still pass; every command named in the file exists as a script.
    - Commit: `docs(web-foundation): record what ran`
    - _Requirements: 6.5, 6.15, 7.13, 9.1, 9.3_

- [ ] 14. Plan status
  - [ ] 14.1 Update PLAN.md status rows
    - `PLAN.md` exists. In its own commit with no other file, set the Status column to DONE only for rows whose Accept column was shown to hold by the runs recorded in `docs/web-foundation/what-ran.md`: row 4.1 (both apps build from one install) and row 2.3 (`tsc --noEmit` passes in both apps; the row text mentions mocks, which this spec dropped, so add a short note rather than rewording the row). Leave row 2.7 as it is, because its Accept column (the id list is referenced by e2e specs) is not met by this spec. Use no em dashes.
    - Test: `git diff --stat` shows only `PLAN.md`.
    - Commit: `docs(plan): mark ui kit and client rows done`
    - _Requirements: 6.5, 9.1_

## Notes

- Every task is required. No optional markers are used.
- Property numbers follow design.md (13 properties). The old Property 5 (brand scanner) and old Property 13 (secret scanner) were removed, and the rest were renumbered contiguously.
- The e2e lint rule (10.3) is covered by example tests and the self-test fixture, not a property.
- Property 11 is tested on the pure `surfaceAttrs` and `transition` outputs, because this spec ships no data-bearing component that renders those surfaces.
- Property 8 runs Orval for each generated case. Keep inputs small and set a long timeout; the 100-run floor is not lowered. If one CI run of it exceeds 5 minutes, the founder must be told.
- The shells make no API call, so they do not depend on the api-client in this spec.
- If Orval 8.47.0 generates no Zod schema for the problem error responses, or its zod output does not work with zod 4.6.7, work stops at 7.3 and the user is asked.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3"] },
    { "id": 3, "tasks": ["1.4"] },
    { "id": 4, "tasks": ["2.1"] },
    { "id": 5, "tasks": ["3"] },
    { "id": 6, "tasks": ["4.1"] },
    { "id": 7, "tasks": ["4.2"] },
    { "id": 8, "tasks": ["4.3"] },
    { "id": 9, "tasks": ["4.4"] },
    { "id": 10, "tasks": ["4.5"] },
    { "id": 11, "tasks": ["5.1"] },
    { "id": 12, "tasks": ["5.2"] },
    { "id": 13, "tasks": ["6"] },
    { "id": 14, "tasks": ["7.1"] },
    { "id": 15, "tasks": ["7.2"] },
    { "id": 16, "tasks": ["7.3"] },
    { "id": 17, "tasks": ["7.4"] },
    { "id": 18, "tasks": ["7.5"] },
    { "id": 19, "tasks": ["7.6"] },
    { "id": 20, "tasks": ["8"] },
    { "id": 21, "tasks": ["9.1"] },
    { "id": 22, "tasks": ["9.2"] },
    { "id": 23, "tasks": ["9.3"] },
    { "id": 24, "tasks": ["9.4"] },
    { "id": 25, "tasks": ["10.1"] },
    { "id": 26, "tasks": ["10.2"] },
    { "id": 27, "tasks": ["10.3"] },
    { "id": 28, "tasks": ["11.1"] },
    { "id": 29, "tasks": ["11.2"] },
    { "id": 30, "tasks": ["11.3"] },
    { "id": 31, "tasks": ["12"] },
    { "id": 32, "tasks": ["13.1"] },
    { "id": 33, "tasks": ["14.1"] }
  ]
}
```
