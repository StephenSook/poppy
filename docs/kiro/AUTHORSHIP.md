# Authorship ledger

Who wrote each commit's content. Categories (PLAN.md 1.11): Kiro IDE, Kiro CLI, human, other.
"Other" here means Claude Code, an agent outside Kiro. Work done through another harness does not
count as Kiro use, so it is listed separately and never claimed as Kiro work.

The first section covers the db/migrations and api/vote-loop branches (PRs 10 and 11). The
section "Earlier commits (Nov 23 to Nov 30)" lists everything on main before those. Merge commits
are not listed. A commit that edits this file can't name its own hash, so the newest
ledger commit is listed by the one after it.

| Commit | Subject | Written by |
|---|---|---|
| 0339f07 | feat(db): scaffold core/packages/db package with drizzle deps | Kiro IDE |
| 18e97eb | feat(engine): export normalizeTaskBody from heldout for db fold-hash use | Kiro IDE |
| b69e7b2 | feat(db): add Drizzle schema for all tables and retry helper with property tests | Kiro IDE |
| ec1a7d2 | chore(deps): lock the db package dependencies | Kiro IDE (pnpm install it ran); committed with Claude Code |
| b94ba08 | feat(db): add migrations for the sealed schema and the five database roles | Kiro IDE; committed with Claude Code |
| 6d19569 | feat(db): add one CREATE TABLE migration per table, parents before children | Kiro IDE; the ballots.pair_id fix by Claude Code |
| 4b9284e | feat(db): add the NOT VALID foreign keys and their ASYNC validation | Kiro IDE; committed with Claude Code |
| adfedce | feat(db): add one CREATE INDEX ASYNC migration per index | Kiro IDE; committed with Claude Code |
| b5663ec | feat(db): add the schema USAGE and table grant migrations | Kiro IDE; committed with Claude Code |
| e3d967d | feat(db): grant the sealed tables and export_files as the design's grants table lists | other (Claude Code) |
| f2d7c12 | chore(db): add the db package eslint config so pnpm lint passes | other (Claude Code) |
| f7ab9d9 | feat(db): add the migration runner with the plain PostgreSQL rewrite and job waits | other (Claude Code) |
| edea079 | test(db): check every Drizzle table against the migrated database | other (Claude Code) |
| 2b19a5f | feat(hooks): add the dsql-lint script and its Kiro hook on migration saves | other (Claude Code) |
| 4db5c00 | ci: run dsql-lint on every migration file | other (Claude Code) |
| e438570 | test(engine): cover normalizeTaskBody in the Property 15 determinism check | other (Claude Code) |
| b1bcb79 | feat(contract): export the committed openapi.json from the contract package | other (Claude Code) |
| 75c1bce | feat(api): scaffold the core/services/api package | other (Claude Code) |
| f29bce1 | feat(api): add problem mapping, retried transactions and the hash-checked output store | other (Claude Code) |
| 3e68e6c | feat(api): rebuild round state from rows and persist advance before each operation | other (Claude Code) |
| 29b2d59 | feat(api): serve the public routes from the contract | other (Claude Code) |
| cc084f0 | feat(api): serve the voter routes V1 to V5 with every rule in the engine | other (Claude Code) |
| 3b4824f | feat(api): wire the request pipeline, local server and Lambda entry | other (Claude Code) |
| 1880319 | feat(api): add the round seed command, which writes zero ballots | other (Claude Code) |
| 7755ae1 | test(api): run the voter loop end to end against a migrated database | other (Claude Code) |
| 8691d9e | ci: apply migrations to a Postgres service and run the database tests | other (Claude Code) |
| 29176fe | feat(api): add the verdict job: reveals and evaluations first, the verdict row last | other (Claude Code) |
| 884cff6 | test(api): recount a stored verdict from its public recompute data | other (Claude Code) |
| 1baabdb | docs(spec): replace em and en dashes in the rating-engine design | other (Claude Code) |
| 0ba4bc6 | feat(guards): add the no-dash check over every tracked text file | other (Claude Code) |
| 2931b20 | ci: run the no-dash check and a gitleaks scan of the full history | other (Claude Code) |
| 473d815 | fix(guards): write the no-dash patterns as escapes so the guard passes itself | other (Claude Code) |
| d3f8caf | fix(db): record an existing CREATE ROLE as applied on plain PostgreSQL, where roles are server-wide | other (Claude Code) |
| 670fdd0 | test(api): write test rows only to TEST_DATABASE_URL, never the dev database | other (Claude Code) |
| 5ba7428 | docs: add the back-end run guide with what ran and what is planned | other (Claude Code) |
| 5bbdebb | build(infra): add the CDK stack for DSQL, the API on Lambda and one CloudFront site per app | other (Claude Code, Stephen's session) |
| 757aaac | fix(infra): keep the brand lowercase in the stack name | other (Claude Code, Stephen's session) |
| b21362a | feat(api): connect to Aurora DSQL with IAM tokens and read outputs from S3 | Kiro CLI (ACP, driven by Claude Code) |
| a92e221 | fix(infra): read the database URL from Secrets Manager; keep DSQL and CloudFront behind flags | other (Claude Code, Stephen's session) |
| b0648de | fix(infra): pass only the database secret ARN to the Lambda | other (Claude Code, Stephen's session) |
| 80acb64 | feat(api): read the database URL from Secrets Manager at cold start | Kiro CLI (ACP, driven by Claude Code) |
| 535d98c | build(infra): deploy each built app to its own Vercel project with /v1 forwarded to the API | other (Claude Code, Stephen's session) |

## web/foundation branch (PR 14)

The commits before 926d4ba (web-foundation spec, ui kit, app shells, checks) were written by the
Kiro CLI over ACP in the Nov 24 session. Commits from the vote-ui spec onward:

| Commit | Subject | Written by |
|---|---|---|
| bf79c59 | feat(arena-web): add outputKind to ArenaConfig | Kiro CLI (ACP, driven by Claude Code) |
| 4e1e4cc | build(arena-web): add React, TanStack Router and Query, and DOM test tooling | Kiro CLI (ACP, driven by Claude Code) |
| 7dc7403 | feat(arena-web): add session storage and API request hooks | Kiro CLI (ACP, driven by Claude Code) |
| 939f6ea | feat(arena-web): add Error_Panel with problem mapping | Kiro CLI (ACP, driven by Claude Code) |
| 93c78aa | feat(arena-web): add the shared route tree and mount it in both apps | Kiro CLI (ACP, driven by Claude Code) |
| a5c1497 | docs(spec): add the vote-ui spec (requirements, design, 16 tasks) | Kiro CLI (ACP, driven by Claude Code) |
| 58321ea | feat(arena-web): add heading focus and reduced-motion helpers | Kiro CLI (ACP, driven by Claude Code) |
| 6346ad5 | feat(arena-web): add the browser Verify check with @noble/hashes 2.4.0 | Kiro CLI (ACP, driven by Claude Code) |
| cf9b9d7 | feat(arena-web): add Home_Screen and boot the API client from VITE_API_BASE_URL | Kiro CLI (ACP, driven by Claude Code) |
| 13cba5f | feat(arena-web): add Join_Screen | Kiro CLI (ACP, driven by Claude Code) |
| 72f26e0 | feat(arena-web): add the sandboxed Output_Pane and layout helper | Kiro CLI (ACP, driven by Claude Code) |
| 35e81d1 | feat(arena-web): add choice keys 1, 2 and T for voting | Kiro CLI (ACP, driven by Claude Code) |
| 760bdb2 | feat(arena-web): add the Vote_Screen state machine | Kiro CLI (ACP, driven by Claude Code) |
| a57cc0e | feat(arena-web): add Seat_Done_Screen with a bookmarkable reveal link | Kiro CLI (ACP, driven by Claude Code) |
| 4300060 | feat(arena-web): add Verdict_Screen list and detail | Kiro CLI (ACP, driven by Claude Code) |
| c80e448 | feat(arena-web): mount ArenaRoot with focus and live regions, and export the screens | Kiro CLI (ACP, driven by Claude Code) |
| 74fda3e | docs(spec): update the vote-ui design and requirements for arenaKind and the isNotCompleteProblem seam | Kiro CLI (ACP, driven by Claude Code) |
| 15c0649, 74715e3, bfeacd6 | docs(spec): vote-ui task status marks and spec metadata | Kiro CLI (ACP, driven by Claude Code) |
| 5e217a7 | build(checks): let arena-web own its React, router, query and DOM-test pins | other (Claude Code, Stephen's session) |
| e4a5d8b | Merge origin/main into web/foundation (turbo.json and lockfile resolved) | other (Claude Code, Stephen's session) |
| 2d6c2d5 | docs(spec): replace em dashes, en dashes and curly quotes in the web-foundation and vote-ui specs | other (Claude Code, Stephen's session) |
| 3105de7 | fix(ui): let Tailwind scan the shared UI kit and arena screens | other (Claude Code, Stephen's session) |

## runner/model-runner branch (PR 15)

Every commit's content was written by the Kiro CLI over ACP from the model-runner spec. Claude Code
split the work into one commit per task and wrote the commit messages.

| Commit | Subject | Written by |
|---|---|---|
| 28baefe | docs(spec): add the model-runner spec (requirements, design, 12 tasks) | Kiro CLI (ACP, driven by Claude Code) |
| 6c3bb95 | build(runner): scaffold @poppy/runner with errors and secret-free logging | Kiro CLI (ACP, driven by Claude Code) |
| d22bae5 | feat(db): grant the round operation role UPDATE on the budget cap for its row lock | Kiro CLI (ACP, driven by Claude Code) |
| 9f49f79 | feat(runner): add hash helpers and the Harness_Ref function with a pin test | Kiro CLI (ACP, driven by Claude Code) |
| a863c3b | feat(runner): add the claude-sonnet-5-5 rate table, cost math and worst-case bound | Kiro CLI (ACP, driven by Claude Code) |
| 90714c2 | feat(runner): add the ModelClient interface, a fake, the Anthropic adapter and key resolution | Kiro CLI (ACP, driven by Claude Code) |
| f2dcec7 | feat(runner): add the outside-the-repo path guard and the directory and S3 output stores | Kiro CLI (ACP, driven by Claude Code) |
| 384a515 | feat(runner): add the budget ledger transactions and the budget command | Kiro CLI (ACP, driven by Claude Code) |
| 80f13e6 | feat(runner): add manifest, envelope and request rendering, and the ref command | Kiro CLI (ACP, driven by Claude Code) |
| 34ba680 | feat(runner): add the resumable state file | Kiro CLI (ACP, driven by Claude Code) |
| 3a51551 | feat(runner): add the plan command and the multi-step run loop | Kiro CLI (ACP, driven by Claude Code) |
| c786f2f | feat(runner): add the idempotent collect command | Kiro CLI (ACP, driven by Claude Code) |
| 0007069 | docs(spec): require bound parameters in the model runner (5.3, 5.3a) | Kiro CLI (ACP, driven by Claude Code) |
| a271a55 | feat(runner): add database adapters that send every value as a bound parameter | Kiro CLI (ACP, driven by Claude Code) |
| 820cfd7 | feat(runner): add the CLI entry point and a runner script that works on Node 22 | Kiro CLI (ACP, driven by Claude Code) |
| 1d54747 | docs(spec): mark model-runner tasks 1 to 12 done | Kiro CLI (ACP, driven by Claude Code) |
| 42d4d4c | docs(spec): resolve runner workflow versions and tasks within the envelope's arena (3.9) | Kiro CLI (ACP, driven by Claude Code) |
| 76c760e | fix(runner): resolve workflow versions and tasks within the envelope's arena | Kiro CLI (ACP, driven by Claude Code) |
## infra follow-ups (PR 16)

| Commit | Subject | Written by |
|---|---|---|
| f2db970 | fix(infra): run the API Lambda at 512 MB, the new account's limit | other (Claude Code, Stephen's session) |
| 2885bf8 | fix(infra): key CloudFront site resources by app folder, not list position | other (Claude Code, Stephen's session) |

## Later on 2026-12-04 (PRs 15 to 22)

PR 15's last two commits came after its section above was written.

| Commit | Subject | Written by |
|---|---|---|
| b69e955 | chore(secrets): ignore the runner's fake AWS key test fixture in gitl... | other (Claude Code, Stephen's session) |
| a7dae60 | docs(spec): replace em and en dashes in the model-runner design so th... | other (Claude Code, Stephen's session) |
| c6dada2 | feat(ui): add the page frame with paper filling the viewport and phon... | Kiro CLI (ACP, driven by Claude Code) |
| 10a198a | fix(arena-web): show focus rings for keyboard users only | Kiro CLI (ACP, driven by Claude Code) |
| 7a3a3fa | feat(arena-web): add the landing frame with a live status line from /... | Kiro CLI (ACP, driven by Claude Code) |
| 774d225 | feat(arena-web): add the bloom wordmark footer | Kiro CLI (ACP, driven by Claude Code) |
| a8e2978 | feat(arena-web): draw the verdict interval as a labeled bar | Kiro CLI (ACP, driven by Claude Code) |
| 103e9f3 | feat(arena-web): label the vote panes Left (1), Right (2) and T, and ... | Kiro CLI (ACP, driven by Claude Code) |
| f1d8b54 | feat(arena-web): add our own ghost mark to empty states and the invit... | Kiro CLI (ACP, driven by Claude Code) |
| 9ad9ef0 | test(arena-web): draw Join codes as the 22-character base64url codes ... | other (Claude Code, Stephen's session) |
| ec83c5b | docs(spec): add the ui-polish spec with its seven tasks done | Kiro CLI (ACP, driven by Claude Code) |
| fb8680e | docs(spec): add the ui-polish Kiro spec metadata | Kiro CLI (ACP, driven by Claude Code) |
| b677ec8 | docs(spec): replace em and en dashes in the ui-polish spec so the CI ... | other (Claude Code, Stephen's session) |
| ad3a9a7 | chore(secrets): ignore the runner's fake AWS key test fixture in gitl... | other (Claude Code, Stephen's session) |
| 148f570 | feat(db): add judge invitations and a hashed judge session token (mig... | Kiro CLI (ACP, driven by Claude Code) |
| e56305d | feat(contract): add the practice routes, the seat reveal and arenaKin... | Kiro CLI (ACP, driven by Claude Code) |
| c454d4b | feat(api): redeem judge invitations into judge sessions that only rea... | Kiro CLI (ACP, driven by Claude Code) |
| ea0776f | feat(api): serve practice pairs that advance per judge, and record pr... | Kiro CLI (ACP, driven by Claude Code) |
| 7b8d092 | feat(api): add the seat reveal route, available only once the round h... | Kiro CLI (ACP, driven by Claude Code) |
| 9ee6d0f | feat(api): return arenaKind on each arena so each app shows only its own | Kiro CLI (ACP, driven by Claude Code) |
| 49f8add | feat(api): seed a retired practice task set and single-use judge codes | Kiro CLI (ACP, driven by Claude Code) |
| 24529e8 | test(api): prove judge ballots never reach counted state and every pr... | Kiro CLI (ACP, driven by Claude Code) |
| 8f431c1 | docs: add the practice and judge door guide | Kiro CLI (ACP, driven by Claude Code) |
| 565ed3d | docs(spec): add the practice spec (judges only; X3 advances per judge... | Kiro CLI (ACP, driven by Claude Code) |
| ef1fc72 | docs(spec): replace em and en dashes in the practice spec so the CI d... | other (Claude Code, Stephen's session) |
| a0e8d0d | test(contract): build app folder names at runtime so core/ never spel... | other (Claude Code, Stephen's session) |
| 3fc90f3 | chore(api-client): regenerate the Orval client for the practice route... | other (Claude Code ran the pinned Orval generator; no hand edits) |
| c3d2a52 | fix(arena-web): show each app only its own arena now that the API alw... | other (Claude Code, Stephen's session) |
| 7a14d4d | test(api): give each practice fixture task body its own fold_hash | other (Claude Code, Stephen's session) |
| aa18e86 | test(api): match the reveal property to the seat rule the API enforces | other (Claude Code, Stephen's session) |
| 67123fb | docs: add the README with live links, what is real, the architecture ... | other (Claude Code, Stephen's session) |
| e9d5ba5 | docs: refresh the README numbers after the practice runs (74 outputs,... | other (Claude Code, Stephen's session) |
| b741837 | feat(api): add seed-practice to attach a practice set and judge codes... | other (Claude Code, Stephen's session) |
| 56808b0 | docs: state the Kiro features, Claude glue rule as it was actually applied | other (Claude Code, Stephen's session) |
| 115f77e | chore: make .env.example list exactly the variables the code reads | other (Claude Code, Stephen's session) |
| 4af7da8 | docs: record that the practice database tests ran and pass in CI, and what CI caught first | other (Claude Code, Stephen's session) |
| c12e2c8 | feat(arena-web): read ?code= and ?round= from the raw query so a code... | Kiro CLI (ACP, driven by Claude Code) |
| e62011e | feat(arena-web): add the judge door: a judge code opens practice, and... | Kiro CLI (ACP, driven by Claude Code) |
| ea698db | feat(arena-web): wire the seat reveal page to the reveal route: pendi... | Kiro CLI (ACP, driven by Claude Code) |
| 87710b4 | feat(arena-web): add the practice screen with an instant, text-only r... | Kiro CLI (ACP, driven by Claude Code) |
| 45f0b28 | feat(arena-web): Finish after the last vote, Left/Right/Tie labels wi... | Kiro CLI (ACP, driven by Claude Code) |
| ac688ff | build(apps): add a dev script and a Vite /v1 proxy so local dev is sa... | Kiro CLI (ACP, driven by Claude Code) |
| 82da2c1 | test(apps): add Playwright e2e that never casts a counted ballot agai... | Kiro CLI (ACP, driven by Claude Code) |
| 501e2de | docs(spec): add the judge-door spec with its tasks done | Kiro CLI (ACP, driven by Claude Code) |
| afda54f | Merge main into docs/preflight (.env.example resolved) | other (Claude Code, Stephen's session) |
| 657b8a3 | build(infra): pass the seatTtlMs context to the API as SEAT_TTL_MS | other (Claude Code, Stephen's session) |
| bebc981 | build(infra): hold a voter's seat for 2 hours on the deployed API | other (Claude Code, Stephen's session) |
| 66483c0 | feat(api): add seed-invitations to create spare single-use voter codes | other (Claude Code, Stephen's session) |
| 35779d8 | docs: say at the top of the plan files that their status marks were not kept up to date | other (Claude Code, Stephen's session) |
| a90c74c | docs: fix the task-list status note; those lists carry no TODO marks | other (Claude Code, Stephen's session) |
| 585546b | ci: check the deployed apps twice a day through judging, read only | other (Claude Code, Stephen's session) |

## Earlier commits (Nov 23 to Nov 30)

From the Kiro session logs: on Nov 23 and 24 Kiro's agent, driven over ACP, wrote the steering,
the arena-core, rating-engine, api-contract and web-foundation specs and their code, and the
first data-model draft. The Nov 30 data-model spec fixes came from the Kiro IDE.

| Commit | Subject | Written by |
|---|---|---|
| a483576 | Initial commit | human (repository created on GitHub) |
| 9ceb3c7 | docs(plan): add the team plan with build phases and coordination rules | other (Claude Code); plan drafted with the founders |
| b68eedf | docs(plan): add Deem's back-end task list | other (Claude Code); plan drafted with the founders |
| bdc57c0 | docs(plan): add Stephen's front-end task list | other (Claude Code); plan drafted with the founders |
| 6187ea9 | docs(steering): add product rules | Kiro CLI (ACP, driven by Claude Code) |
| ae6d186 | docs(steering): add honesty and evidence rules | Kiro CLI (ACP, driven by Claude Code) |
| 08dd425 | docs(steering): add tech stack | Kiro CLI (ACP, driven by Claude Code) |
| 2d423d6 | docs(steering): add repo structure | Kiro CLI (ACP, driven by Claude Code) |
| d6f98a4 | docs(steering): add design rules | Kiro CLI (ACP, driven by Claude Code) |
| e03ca39 | docs(steering): add one-commit-per-change rule | Kiro CLI (ACP, driven by Claude Code) |
| 64b3c63 | chore: add gitignore | Kiro CLI (ACP, driven by Claude Code) |
| 8aa612a | chore: add env example with placeholder names | Kiro CLI (ACP, driven by Claude Code) |
| b5c3ddf | chore: add kiroignore | other (Claude Code) (the one Session 1 file Kiro did not write) |
| dc33ea9 | docs(spec): add arena-core requirements | Kiro CLI (ACP, driven by Claude Code) |
| 3230218 | docs(spec): add arena-core seed secrecy and ballot input requirement | Kiro CLI (ACP, driven by Claude Code) |
| a507139 | docs(spec): add arena-core design and correctness properties | Kiro CLI (ACP, driven by Claude Code) |
| 51e278d | docs(spec): add arena-core task list | Kiro CLI (ACP, driven by Claude Code) |
| f2b2765 | feat(engine): set up the workspace and the engine package | Kiro CLI (ACP, driven by Claude Code) |
| bb09060 | feat(engine): add shared types, the Result type and error codes | Kiro CLI (ACP, driven by Claude Code) |
| a132bae | docs(spec): define the Arm type in the arena-core design | Kiro CLI (ACP, driven by Claude Code) |
| 2d7ec36 | feat(engine): add the seeded generator and the missing-seed error | Kiro CLI (ACP, driven by Claude Code) |
| da5271a | docs(spec): draw opaque ids from a separate unguessable id source | Kiro CLI (ACP, driven by Claude Code) |
| b62915b | docs(spec): align arena-core tasks with the separate id source | Kiro CLI (ACP, driven by Claude Code) |
| 5371479 | ci: add the typecheck and test workflow | Kiro CLI (ACP, driven by Claude Code) |
| 5634f2d | feat(engine): add seed kinds and practice-seed separation | Kiro CLI (ACP, driven by Claude Code) |
| f82df3a | feat(engine): add the purity guard | Kiro CLI (ACP, driven by Claude Code) |
| a9fa042 | feat(engine): add the static text scan | Kiro CLI (ACP, driven by Claude Code) |
| ed1ca14 | docs(spec): require distinct tasks per seat from the shared task set | Kiro CLI (ACP, driven by Claude Code) |
| ef97c18 | feat(engine): validate the round plan | Kiro CLI (ACP, driven by Claude Code) |
| 1266a6d | feat(engine): build the seat schedule | Kiro CLI (ACP, driven by Claude Code) |
| 46cb9cf | docs(spec): take a generator in the arena-core schedule builder | Kiro CLI (ACP, driven by Claude Code) |
| 2d25cd2 | test(engine): add the Property 8 test for plan arithmetic and schedule | Kiro CLI (ACP, driven by Claude Code) |
| d41e128 | feat(engine): assign sides | Kiro CLI (ACP, driven by Claude Code) |
| af459f4 | test(engine): add the Property 2 test for side assignment | Kiro CLI (ACP, driven by Claude Code) |
| 55d6603 | fix(engine): return a validation error for a missing schedule generator | Kiro CLI (ACP, driven by Claude Code) |
| 5a793aa | test(engine): assert exact task keys and cover more plan shapes in Property 8 | Kiro CLI (ACP, driven by Claude Code) |
| 8fe3129 | fix(engine): bound round plans, check equations exactly, describe bad fields by type | Kiro CLI (ACP, driven by Claude Code) |
| 96e1d04 | test(engine): reject a numeric practice seed equal to a counted seed | Kiro CLI (ACP, driven by Claude Code) |
| ca8eeca | fix(engine): close purity rule gaps for nested, destructured and reflective access | Kiro CLI (ACP, driven by Claude Code) |
| cea9589 | test(engine): require both placements for every pair in Property 2 | Kiro CLI (ACP, driven by Claude Code) |
| f5445db | fix(engine): scan every text file and fail on sealed entries that cannot be checked | Kiro CLI (ACP, driven by Claude Code) |
| 60f0c0b | fix(engine): decode UTF-16, skip binary formats and keep sealed text out of errors | Kiro CLI (ACP, driven by Claude Code) |
| 79554ab | fix(engine): check distinct tasks per seat before the total size limit | Kiro CLI (ACP, driven by Claude Code) |
| eb5f39c | fix(engine): allow deterministic Math and Date destructuring in the purity rule | Kiro CLI (ACP, driven by Claude Code) |
| cf74157 | fix(engine): fail the text scan on files it cannot decode | Kiro CLI (ACP, driven by Claude Code) |
| f2d2cbc | fix(engine): allow only UTC and parse to be destructured from Date | Kiro CLI (ACP, driven by Claude Code) |
| 80f7da4 | docs(spec): carry workflow and task ids in the private mapping | Kiro CLI (ACP, driven by Claude Code) |
| a79ac13 | feat(engine): build the pair view and the private mapping | Kiro CLI (ACP, driven by Claude Code) |
| 4cd79e1 | test(engine): add the Property 1 test for blinding | Kiro CLI (ACP, driven by Claude Code) |
| 1c73c99 | test(engine): add the Property 9 test for the pair view round trip | Kiro CLI (ACP, driven by Claude Code) |
| 9fd6824 | fix(engine): reject empty ids when parsing a pair view | Kiro CLI (ACP, driven by Claude Code) |
| bc32125 | docs(spec): mark property-test tasks, record their results and add the dependency graph | Kiro CLI (ACP, driven by Claude Code) |
| 1653a2d | feat(engine): record ballots | Kiro CLI (ACP, driven by Claude Code) |
| 0f2608a | feat(engine): translate a choice to an arm result | Kiro CLI (ACP, driven by Claude Code) |
| 2e9bd9a | test(engine): add the Property 10 test for choice translation | Kiro CLI (ACP, driven by Claude Code) |
| 156a409 | feat(engine): request a seat | Kiro CLI (ACP, driven by Claude Code) |
| 5cb442c | docs(spec): return the new state from requestSeat | Kiro CLI (ACP, driven by Claude Code) |
| abfc1db | docs(spec): require counted ballots to match the seat schedule | Kiro CLI (ACP, driven by Claude Code) |
| 2ddf627 | feat(engine): enforce the seat ballot rules | Kiro CLI (ACP, driven by Claude Code) |
| 6501bad | test(engine): add the Property 7 test for seat rules | Kiro CLI (ACP, driven by Claude Code) |
| 10f1151 | docs(spec): describe the checked entry points and the plan-checked round state | Kiro CLI (ACP, driven by Claude Code) |
| f42591e | fix(engine): export only checked write paths, freeze round state, check schedules against the plan | Kiro CLI (ACP, driven by Claude Code) |
| fa3662f | fix(engine): reject pair outputs that contain the pair's private ids | Kiro CLI (ACP, driven by Claude Code) |
| 69552b1 | test(engine): keep Property 9 outputs free of the pair's private ids | Kiro CLI (ACP, driven by Claude Code) |
| 32c4b3b | fix(engine): build the pair view from a snapshot taken before the id source runs | Kiro CLI (ACP, driven by Claude Code) |
| eff1f27 | docs(spec): describe schedule quota checks, the exports map and restoreRoundState | Kiro CLI (ACP, driven by Claude Code) |
| f88b1b2 | fix(engine): check schedule quotas, snapshot ballots, restore frozen state, limit exports | Kiro CLI (ACP, driven by Claude Code) |
| 5aacdac | fix(engine): trust only engine-built state and snapshot schedules before checking | Kiro CLI (ACP, driven by Claude Code) |
| 5fc226f | docs(spec): describe the restore trust rule and the schedule snapshot | Kiro CLI (ACP, driven by Claude Code) |
| cf3115a | feat(engine): add frozen exclusion rules and the exclusion decision | Kiro CLI (ACP, driven by Claude Code) |
| 8914658 | feat(engine): mark seats at seat close | Kiro CLI (ACP, driven by Claude Code) |
| 0e1b112 | docs(spec): return a Result from advance and run it first in every operation | Kiro CLI (ACP, driven by Claude Code) |
| 37f80bf | feat(engine): release seats and create replacements | Kiro CLI (ACP, driven by Claude Code) |
| f8da2b4 | feat(engine): filter the verdict ballots by evidence class | Kiro CLI (ACP, driven by Claude Code) |
| 8e09d04 | feat(engine): compute tallies from the full history | Kiro CLI (ACP, driven by Claude Code) |
| fbe81a5 | docs(spec): return a Result from tally | Kiro CLI (ACP, driven by Claude Code) |
| f55e992 | test(engine): add the Property 3 test for ballots and tally | Kiro CLI (ACP, driven by Claude Code) |
| 061ccf8 | test(engine): add the Property 5 test for practice isolation | Kiro CLI (ACP, driven by Claude Code) |
| 55968f3 | docs(spec): store the round deadline at creation and return a Result from roundStatus | Kiro CLI (ACP, driven by Claude Code) |
| 66eacf1 | feat(engine): derive the round status and close the round | Kiro CLI (ACP, driven by Claude Code) |
| 3434f82 | feat(engine): make a complete or closed round final | Kiro CLI (ACP, driven by Claude Code) |
| 3a0d175 | docs(spec): return the state with the verdict request record and check it on restore | Kiro CLI (ACP, driven by Claude Code) |
| 938c477 | feat(engine): add the verdict gate | Kiro CLI (ACP, driven by Claude Code) |
| df5a4a2 | fix(engine): release no seat on a complete or closed round | Kiro CLI (ACP, driven by Claude Code) |
| 27e4846 | fix(engine): store the seat deadline at assignment and close seats against it | Kiro CLI (ACP, driven by Claude Code) |
| f057718 | docs(spec): require the seat deadline at assignment | Kiro CLI (ACP, driven by Claude Code) |
| 2ea5de2 | docs(spec): decide a seat exclusion only on a complete seat | Kiro CLI (ACP, driven by Claude Code) |
| 38d2369 | fix(engine): exclude a seat only when every counted ballot is cast | Kiro CLI (ACP, driven by Claude Code) |
| 2b64090 | docs(spec): describe which tally mappings are checked | Kiro CLI (ACP, driven by Claude Code) |
| 7ffc54e | fix(engine): read only counted mappings in the tally and translate the selected record | Kiro CLI (ACP, driven by Claude Code) |
| ace5c41 | fix(engine): refuse restored states the engine could not produce | Kiro CLI (ACP, driven by Claude Code) |
| b25cea9 | docs(spec): list the restore consistency checks | Kiro CLI (ACP, driven by Claude Code) |
| 626f3ed | fix(engine): refuse restored replacement cycles and ballots at or after a deadline | Kiro CLI (ACP, driven by Claude Code) |
| 7181943 | fix(engine): read each tally mapping once and use that copy | Kiro CLI (ACP, driven by Claude Code) |
| bae3763 | docs(spec): add the replacement order and deadline restore checks and the single mapping read | Kiro CLI (ACP, driven by Claude Code) |
| 1e481ed | fix(engine): require the replacement seat id on restore | Kiro CLI (ACP, driven by Claude Code) |
| a7a3c31 | fix(engine): refuse getter fields in tally history without calling them | Kiro CLI (ACP, driven by Claude Code) |
| 29a6abf | docs(spec): add the replacement id restore check and the tally accessor refusal | Kiro CLI (ACP, driven by Claude Code) |
| 7fe76e2 | test(engine): add the Property 4 test for round completion | Kiro CLI (ACP, driven by Claude Code) |
| a4f2269 | test(engine): add the Property 13 test for the round deadline | Kiro CLI (ACP, driven by Claude Code) |
| e0dfc46 | test(engine): add the Property 14 test for the verdict gate | Kiro CLI (ACP, driven by Claude Code) |
| 669c8d1 | test(engine): add the Property 11 test for exclusion independence | Kiro CLI (ACP, driven by Claude Code) |
| 740f3c5 | docs(spec): store the plan in the round state and list the restore plan checks | Kiro CLI (ACP, driven by Claude Code) |
| a57b242 | test(engine): add the Property 12 test for release and replacement | Kiro CLI (ACP, driven by Claude Code) |
| cd0b964 | feat(engine): store the round plan and check restored seats against it | Kiro CLI (ACP, driven by Claude Code) |
| 3c6a54c | docs(spec): define the retirement marker and the held-out redaction | Kiro CLI (ACP, driven by Claude Code) |
| b415e70 | feat(engine): protect held-out tasks and fail closed on missing sealed bodies | Kiro CLI (ACP, driven by Claude Code) |
| 473e986 | test(engine): add the Property 6 test for held-out isolation | Kiro CLI (ACP, driven by Claude Code) |
| bdda20f | test(engine): add the Property 15 test for determinism and purity | Kiro CLI (ACP, driven by Claude Code) |
| 32942bf | test(engine): guard the count and runs of the fifteen property tests | Kiro CLI (ACP, driven by Claude Code) |
| 3697a36 | feat(engine): add a browser entry point without mappings, seeds or sealed text | Kiro CLI (ACP, driven by Claude Code) |
| 91f6ce7 | test(engine): check Node and happy-dom outputs against one golden file | Kiro CLI (ACP, driven by Claude Code) |
| 217b8eb | chore(engine): lint the test files, with the purity rule off for tests only | Kiro CLI (ACP, driven by Claude Code) |
| 3796658 | ci: run lint in CI so the purity rule gates every push | Kiro CLI (ACP, driven by Claude Code) |
| 10dad77 | fix(engine): limit the browser entry to voter types and the pair view | Kiro CLI (ACP, driven by Claude Code) |
| 1a425c9 | test(engine): reject skips and numRuns expressions in the property guard | Kiro CLI (ACP, driven by Claude Code) |
| 4f5eb9e | fix(engine): fold case through upper case in held-out matching | Kiro CLI (ACP, driven by Claude Code) |
| 796d8a7 | fix(engine): make the restore index-to-id check one-to-one | Kiro CLI (ACP, driven by Claude Code) |
| 9d4ec01 | test(engine): bundle the browser entry for the browser platform | Kiro CLI (ACP, driven by Claude Code) |
| e7ede02 | test(engine): add fresh judge and guest ballots to Property 4 | Kiro CLI (ACP, driven by Claude Code) |
| b13d5d6 | fix(engine): check the redacted output again and fail closed | Kiro CLI (ACP, driven by Claude Code) |
| 465dd8d | test(engine): bundle the file that package.json exports as the browser entry | Kiro CLI (ACP, driven by Claude Code) |
| 532dc37 | fix(engine): fold case as lower, upper, lower so a capital sharp s matches | Kiro CLI (ACP, driven by Claude Code) |
| 691ccdd | test(engine): close the next-line and bracket-access gaps in the property guard | Kiro CLI (ACP, driven by Claude Code) |
| 8c0fda6 | fix(engine): refuse a restored state with one study identity on two seats | Kiro CLI (ACP, driven by Claude Code) |
| 915dae4 | test(engine): compare the verdict input before and after practice ballots in Property 4 | Kiro CLI (ACP, driven by Claude Code) |
| 9aea455 | fix(engine): check the text of numbers in the redacted output | Kiro CLI (ACP, driven by Claude Code) |
| 0efbd3c | fix(engine): never overwrite a field when a redacted key collides | Kiro CLI (ACP, driven by Claude Code) |
| 98cb921 | docs(spec): rating-engine requirements | Kiro CLI (ACP, driven by Claude Code) |
| 6aee5c4 | docs(spec): rating-engine design with 10 properties | Kiro CLI (ACP, driven by Claude Code) |
| 66085c4 | docs(spec): rating-engine task list | Kiro CLI (ACP, driven by Claude Code) |
| 5f9d422 | test(engine): require export targets that start with ./ in the bundle test | Kiro CLI (ACP, driven by Claude Code) |
| 6f84c23 | fix(engine): check booleans and null in the redacted output | Kiro CLI (ACP, driven by Claude Code) |
| fb2364e | fix(engine): check restored exclusion records against seats and frozen rules | Kiro CLI (ACP, driven by Claude Code) |
| c898938 | fix(engine): reserve unchanged keys before naming redacted keys | Kiro CLI (ACP, driven by Claude Code) |
| f76f4ff | docs(steering): add the api-contract rules | Kiro CLI (ACP, driven by Claude Code) |
| 6b03bc2 | docs(spec): mark rating-engine task 1 done | Kiro CLI (ACP, driven by Claude Code) |
| da96a70 | feat(engine): add the exact-math purity rule for the rating module | Kiro CLI (ACP, driven by Claude Code) |
| bf6102d | docs(spec): mark rating-engine task 2 done | Kiro CLI (ACP, driven by Claude Code) |
| c6a14d7 | feat(engine): add the rating error codes | Kiro CLI (ACP, driven by Claude Code) |
| 58dbf1d | feat(engine): add the rating types and constants | Kiro CLI (ACP, driven by Claude Code) |
| b479100 | docs(spec): mark rating-engine task 3 done | Kiro CLI (ACP, driven by Claude Code) |
| a6d0bdf | docs(spec): mark rating-engine task 4 done | Kiro CLI (ACP, driven by Claude Code) |
| f132587 | feat(engine): validate the rating input header in the stated order | Kiro CLI (ACP, driven by Claude Code) |
| 644d4f8 | feat(engine): check the verdict seed against its commitment | Kiro CLI (ACP, driven by Claude Code) |
| dd5cdd2 | docs(spec): mark rating-engine task 5 done | Kiro CLI (ACP, driven by Claude Code) |
| 2a943b7 | feat(engine): validate the rating records | Kiro CLI (ACP, driven by Claude Code) |
| 82e7ab9 | docs(spec): mark rating-engine task 6 done | Kiro CLI (ACP, driven by Claude Code) |
| b3ae79c | docs(spec): mark rating-engine task 7 done | Kiro CLI (ACP, driven by Claude Code) |
| b8dabb8 | feat(engine): score rating records into exact point win shares | Kiro CLI (ACP, driven by Claude Code) |
| bbd380e | docs(spec): api-contract requirements | Kiro CLI (ACP, driven by Claude Code) |
| f8d1ea9 | docs(steering): ballot token as idempotency key, practice-only reveal | Kiro CLI (ACP, driven by Claude Code) |
| fcfdcd7 | docs(spec): api-contract design | Kiro CLI (ACP, driven by Claude Code) |
| 142974a | docs(spec): mark rating-engine task 8 done | Kiro CLI (ACP, driven by Claude Code) |
| d37be62 | test(engine): add the Property 3 test for exact win shares | Kiro CLI (ACP, driven by Claude Code) |
| e83baf1 | docs(spec): api-contract task list | Kiro CLI (ACP, driven by Claude Code) |
| 1fbf287 | docs(spec): mark rating-engine task 9 done | Kiro CLI (ACP, driven by Claude Code) |
| 6f3d572 | feat(engine): draw bias-free task resamples for the bootstrap | Kiro CLI (ACP, driven by Claude Code) |
| ce99990 | feat(contract): create the contract package with pinned zod and hono | Kiro CLI (ACP, driven by Claude Code) |
| d4a5420 | docs(spec): pin only direct contract dependencies and mark task 1 done | Kiro CLI (ACP, driven by Claude Code) |
| c47a713 | docs(spec): mark rating-engine task 10 done | Kiro CLI (ACP, driven by Claude Code) |
| c8d9999 | feat(engine): add the nearest-rank percentile and the integer gate | Kiro CLI (ACP, driven by Claude Code) |
| 34ba6b3 | test(contract): pin zod, @hono/zod-openapi and hono exactly | Kiro CLI (ACP, driven by Claude Code) |
| e7f5428 | docs(spec): mark api-contract task 2 done | Kiro CLI (ACP, driven by Claude Code) |
| 43970f1 | feat(contract): add the common schemas | Kiro CLI (ACP, driven by Claude Code) |
| 820f6bc | feat(engine): assemble computeWith and computeRatingVerdict | Kiro CLI (ACP, driven by Claude Code) |
| 88717f5 | docs(spec): mark api-contract task 3 done | Kiro CLI (ACP, driven by Claude Code) |
| ef1241b | docs(spec): mark rating-engine task 11 done | Kiro CLI (ACP, driven by Claude Code) |
| 121e617 | test(engine): add the Property 1 test for ordered validation | Kiro CLI (ACP, driven by Claude Code) |
| c21b4d2 | docs(spec): mark rating-engine task 12 done | Kiro CLI (ACP, driven by Claude Code) |
| fcc8b2a | feat(contract): add the problem registry | Kiro CLI (ACP, driven by Claude Code) |
| 3b2a2d1 | docs(spec): mark api-contract task 4 done | Kiro CLI (ACP, driven by Claude Code) |
| 04e672a | test(engine): add the Property 2 test for the seed commitment | Kiro CLI (ACP, driven by Claude Code) |
| c4fb05c | docs(spec): mark rating-engine task 13 done | Kiro CLI (ACP, driven by Claude Code) |
| 0aa9b27 | test(contract): add the Property 4 test for the problem registry | Kiro CLI (ACP, driven by Claude Code) |
| f79cd38 | docs(spec): mark api-contract task 5 done | Kiro CLI (ACP, driven by Claude Code) |
| be94cc2 | test(engine): add the Property 4 test for seed-only resample draws | Kiro CLI (ACP, driven by Claude Code) |
| 1d81541 | docs(spec): mark rating-engine task 14 done | Kiro CLI (ACP, driven by Claude Code) |
| 46ec6ad | test(engine): add the Property 5 test against an independent reference model | Kiro CLI (ACP, driven by Claude Code) |
| 62d3f09 | docs(spec): mark rating-engine task 15 done | Kiro CLI (ACP, driven by Claude Code) |
| 9f72d06 | feat(contract): add the engine-aligned schemas with type-equality tests | Kiro CLI (ACP, driven by Claude Code) |
| d108601 | docs(spec): mark api-contract task 6 done | Kiro CLI (ACP, driven by Claude Code) |
| 48e7710 | docs(spec): mark api-contract task 7 done | Kiro CLI (ACP, driven by Claude Code) |
| c22b03d | test(contract): add the Property 6 test for the three-field ballot request | Kiro CLI (ACP, driven by Claude Code) |
| 8a54609 | feat(engine): add the rating verdict serializer and parser | Kiro CLI (ACP, driven by Claude Code) |
| a191a21 | docs(spec): mark rating-engine task 16 done | Kiro CLI (ACP, driven by Claude Code) |
| 460364a | test(contract): add the Property 7 test for the PairView schema | Kiro CLI (ACP, driven by Claude Code) |
| e101ffc | docs(spec): mark api-contract task 8 done | Kiro CLI (ACP, driven by Claude Code) |
| 5168aa8 | docs(spec): mark rating-engine task 17 done | Kiro CLI (ACP, driven by Claude Code) |
| 58a282b | test(engine): add the Property 6 test for verdict serialization | Kiro CLI (ACP, driven by Claude Code) |
| bf95f25 | feat(contract): add the forbidden-key guard | Kiro CLI (ACP, driven by Claude Code) |
| fc16e36 | docs(spec): mark api-contract task 9 done | Kiro CLI (ACP, driven by Claude Code) |
| 50913c0 | feat(engine): add recomputeRatingVerdict and the rating barrel | Kiro CLI (ACP, driven by Claude Code) |
| d047d1e | docs(spec): mark rating-engine task 18 done | Kiro CLI (ACP, driven by Claude Code) |
| e9bedd8 | docs(spec): mark api-contract task 10 done | Kiro CLI (ACP, driven by Claude Code) |
| f37bcf3 | feat(contract): add the engine error mapping | Kiro CLI (ACP, driven by Claude Code) |
| 9412fbe | docs(spec): mark rating-engine task 19 done | Kiro CLI (ACP, driven by Claude Code) |
| fd6d17f | test(engine): add the Property 7 test for order invariance | Kiro CLI (ACP, driven by Claude Code) |
| 3da2be1 | docs(spec): mark api-contract task 11 done | Kiro CLI (ACP, driven by Claude Code) |
| db963ba | test(contract): add the Property 12 test for a total, leak-free error mapping | Kiro CLI (ACP, driven by Claude Code) |
| 8cf414b | test(engine): add the Property 8 test for monotonicity | Kiro CLI (ACP, driven by Claude Code) |
| a78c2b5 | docs(spec): mark rating-engine task 20 done | Kiro CLI (ACP, driven by Claude Code) |
| 4b6751e | test(engine): add the Property 10 test for workflow independence | Kiro CLI (ACP, driven by Claude Code) |
| ee6a288 | docs(spec): mark rating-engine task 21 done | Kiro CLI (ACP, driven by Claude Code) |
| 8bf5888 | feat(contract): declare the public route group | Kiro CLI (ACP, driven by Claude Code) |
| bbd663e | docs(spec): mark api-contract task 12 done | Kiro CLI (ACP, driven by Claude Code) |
| 1c7a16b | docs(spec): mark rating-engine task 22 done | Kiro CLI (ACP, driven by Claude Code) |
| 50df994 | feat(engine): export the rating names from both entry points | Kiro CLI (ACP, driven by Claude Code) |
| ac95e14 | docs(spec): mark api-contract task 13 done | Kiro CLI (ACP, driven by Claude Code) |
| f2e8060 | feat(contract): declare the voter route group | Kiro CLI (ACP, driven by Claude Code) |
| 23c8bb7 | docs(spec): mark rating-engine task 23 done | Kiro CLI (ACP, driven by Claude Code) |
| 555f7e4 | test(engine): add the Property 9 test for one recompute across entry points | Kiro CLI (ACP, driven by Claude Code) |
| 7778feb | feat(contract): add the route registry and the package index | Kiro CLI (ACP, driven by Claude Code) |
| a5a6d2f | docs(spec): mark api-contract task 14 done | Kiro CLI (ACP, driven by Claude Code) |
| 2beba28 | docs(spec): mark rating-engine task 24 done | Kiro CLI (ACP, driven by Claude Code) |
| e0258b0 | test(engine): check the browser bundle's module graph with esbuild | Kiro CLI (ACP, driven by Claude Code) |
| 759ce46 | test(contract): add the Property 1 test for a request id on every response | Kiro CLI (ACP, driven by Claude Code) |
| 89b5d1e | docs(spec): mark api-contract task 15 done | Kiro CLI (ACP, driven by Claude Code) |
| 2e17ad0 | test(engine): add the rating fixtures to the cross-runtime golden check | Kiro CLI (ACP, driven by Claude Code) |
| 365dfe1 | docs(spec): mark rating-engine task 25 done | Kiro CLI (ACP, driven by Claude Code) |
| 1905125 | test(contract): add the Property 2 test for blinded-class schemas | Kiro CLI (ACP, driven by Claude Code) |
| 5eaa782 | docs(spec): mark api-contract task 16 done | Kiro CLI (ACP, driven by Claude Code) |
| 46ba3f2 | docs(spec): mark rating-engine task 26 done | Kiro CLI (ACP, driven by Claude Code) |
| 9a6e190 | feat(engine): add the Node timing harness for the rating recompute | Kiro CLI (ACP, driven by Claude Code) |
| 58308ec | test(contract): add the Property 3 test for strict request schemas | Kiro CLI (ACP, driven by Claude Code) |
| 17a6955 | docs(spec): mark api-contract task 17 done | Kiro CLI (ACP, driven by Claude Code) |
| 346ae51 | docs(spec): mark api-contract task 18 done | Kiro CLI (ACP, driven by Claude Code) |
| 6e98b23 | test(contract): add the Property 8 test for tally-free voter responses | Kiro CLI (ACP, driven by Claude Code) |
| 4f9857c | test(engine): add shared property-guard helpers and the rating guard | Kiro CLI (ACP, driven by Claude Code) |
| d878861 | docs(spec): mark rating-engine task 27 done | Kiro CLI (ACP, driven by Claude Code) |
| 06b9241 | test(contract): add the Property 9 test for complete-round verdicts only | Kiro CLI (ACP, driven by Claude Code) |
| 4f63c57 | docs(spec): mark api-contract task 19 done | Kiro CLI (ACP, driven by Claude Code) |
| 7d339a7 | docs(spec): mark rating-engine task 28 done | Kiro CLI (ACP, driven by Claude Code) |
| dad9c63 | test(engine): switch the arena-core property guard to the shared helpers | Kiro CLI (ACP, driven by Claude Code) |
| 974ebce | docs(spec): mark api-contract task 20 done | Kiro CLI (ACP, driven by Claude Code) |
| 9a4b56f | test(contract): add the Property 14 test for leaks found at any depth | Kiro CLI (ACP, driven by Claude Code) |
| 107ca58 | docs(spec): mark rating-engine task 29 done | Kiro CLI (ACP, driven by Claude Code) |
| 8d803e9 | test(engine): label the synthetic fixtures in two rating test files | Kiro CLI (ACP, driven by Claude Code) |
| 9feb7e7 | docs(spec): mark api-contract task 21 done | Kiro CLI (ACP, driven by Claude Code) |
| f336b1f | feat(contract): add the OpenAPI generator and commit the document | Kiro CLI (ACP, driven by Claude Code) |
| 434431c | docs(spec): mark api-contract task 22 done | Kiro CLI (ACP, driven by Claude Code) |
| 5a9b061 | test(contract): add the Property 5 test for a deterministic OpenAPI document | Kiro CLI (ACP, driven by Claude Code) |
| 39b90bd | ci: fail when openapi.json differs from the generated document | Kiro CLI (ACP, driven by Claude Code) |
| d888423 | docs(spec): mark api-contract task 23 done | Kiro CLI (ACP, driven by Claude Code) |
| cb43378 | fix(engine): cap the bootstrap draws per verdict at ten million | Kiro CLI (ACP, driven by Claude Code) |
| f0fcd4d | fix(engine): refuse verdict bytes the serializer cannot write | Kiro CLI (ACP, driven by Claude Code) |
| 62c97b9 | fix(contract): close voter responses and check them per branch | Kiro CLI (ACP, driven by Claude Code) |
| 57f1f4d | fix(engine): refuse every verdict the writer could not produce | Kiro CLI (ACP, driven by Claude Code) |
| 224f2fc | fix(contract): declare a strict empty body for the seat claim | Kiro CLI (ACP, driven by Claude Code) |
| 71e502b | fix(contract): declare validation-error on every route with strict input | Kiro CLI (ACP, driven by Claude Code) |
| e99aa56 | fix(contract): map only client-caused validation pairs to 422 | Kiro CLI (ACP, driven by Claude Code) |
| 37f13a8 | fix(engine): read each rating input field once | Kiro CLI (ACP, driven by Claude Code) |
| 894e230 | test(engine): reach every bad value and assert code-unit order | Kiro CLI (ACP, driven by Claude Code) |
| c9a7a4c | fix(contract): describe the manifest export as a JSON object | Kiro CLI (ACP, driven by Claude Code) |
| bc2a4e3 | fix(contract): keep literal problem statuses in route types | Kiro CLI (ACP, driven by Claude Code) |
| 6722f23 | fix(contract): give each generator run its own temp file | Kiro CLI (ACP, driven by Claude Code) |
| 90fca1b | fix(engine): use only erasable TypeScript syntax | Kiro CLI (ACP, driven by Claude Code) |
| 6bef3da | docs(spec): mark api-contract task 24 done and describe its checks | Kiro CLI (ACP, driven by Claude Code) |
| 71e9035 | feat(contract): check rating types and map rating errors | Kiro CLI (ACP, driven by Claude Code) |
| 113b433 | fix(contract): check voter response keys by exact path | Kiro CLI (ACP, driven by Claude Code) |
| 71bd0cf | fix(contract): declare a strict query on every route | Kiro CLI (ACP, driven by Claude Code) |
| f0b5e79 | fix(contract): log only fixed selectors for engine errors | Kiro CLI (ACP, driven by Claude Code) |
| 3feac94 | fix(contract): type problem bodies per status | Kiro CLI (ACP, driven by Claude Code) |
| af82997 | fix(contract): compare key paths by segment | Kiro CLI (ACP, driven by Claude Code) |
| 87dd5f2 | fix(engine): let the timing doc hold measured rows | Kiro CLI (ACP, driven by Claude Code) |
| f2a60ce | docs(engine): record the first rating timing | Kiro CLI (ACP, driven by Claude Code) |
| cfbb5d7 | docs(steering): add the database rules | Kiro CLI (ACP, driven by Claude Code) |
| 8a0391b | docs(spec): draft data-model design and requirements for review | Kiro CLI (ACP, driven by Claude Code) |
| fe30e9d | docs: record model permissions and the provisional decision | Kiro CLI (ACP, driven by Claude Code) |
| 79230ce | docs(spec): add web-foundation design | Kiro CLI (ACP, driven by Claude Code) |
| a89b39f | docs(spec): add web-foundation requirements | Kiro CLI (ACP, driven by Claude Code) |
| e05a29d | docs(spec): add web-foundation tasks | Kiro CLI (ACP, driven by Claude Code) |
| 5a14849 | build(workspace): add the build task and a shared strict tsconfig | Kiro CLI (ACP, driven by Claude Code) |
| 2eb3c3a | docs(spec): mark web-foundation tasks 1.1 and 1.2 done | Kiro CLI (ACP, driven by Claude Code) |
| 7e60cab | feat(checks): add the checks package with tsconfig and env example tests | Kiro CLI (ACP, driven by Claude Code) |
| 53a98ea | feat(checks): add pinned-version and app-name checks | Kiro CLI (ACP, driven by Claude Code) |
| 62872cd | docs(spec): mark web-foundation tasks 1.3 and 1.4 done | Kiro CLI (ACP, driven by Claude Code) |
| 32e1366 | docs(spec): mark web-foundation task 2.1 done | Kiro CLI (ACP, driven by Claude Code) |
| de87d32 | docs(steering): generate clients with no mocks | Kiro CLI (ACP, driven by Claude Code) |
| 853545a | docs(spec): mark web-foundation tasks 4.1 and 4.2 done | Kiro CLI (ACP, driven by Claude Code) |
| dd60c82 | feat(ui): add the token theme, self-hosted fonts and reduced motion | Kiro CLI (ACP, driven by Claude Code) |
| b7d8e92 | docs(spec): mark web-foundation tasks 4.3 and 4.4 done | Kiro CLI (ACP, driven by Claude Code) |
| f2a908d | feat(ui): add the color lint and the contrast check | Kiro CLI (ACP, driven by Claude Code) |
| 20edc0e | docs(spec): mark web-foundation tasks 4.5 and 5.1 done | Kiro CLI (ACP, driven by Claude Code) |
| 9c7883f | feat(ui): add the token-only Button and the ui exports | Kiro CLI (ACP, driven by Claude Code) |
| fa2d124 | feat(arena-web): add the arena config and its validator | Kiro CLI (ACP, driven by Claude Code) |
| 72c24f4 | feat(arena-web): add the test-id contract and the reveal state machine | Kiro CLI (ACP, driven by Claude Code) |
| f1dab8d | docs(spec): mark web-foundation task 5.2 done | Kiro CLI (ACP, driven by Claude Code) |
| 56ff197 | docs(spec): mark web-foundation tasks 7.1 and 7.2 done | Kiro CLI (ACP, driven by Claude Code) |
| c9c0487 | feat(api-client): add the fetch mutator and the Orval configs with no mocks | Kiro CLI (ACP, driven by Claude Code) |
| bbbaf08 | feat(api-client): generate the typed client and Zod schemas from the contract | Kiro CLI (ACP, driven by Claude Code) |
| fe6edb4 | feat(api-client): map problem+json errors to typed errors | Kiro CLI (ACP, driven by Claude Code) |
| 97e7060 | docs(spec): mark web-foundation tasks 7.3 and 7.4 done | Kiro CLI (ACP, driven by Claude Code) |
| b922a5e | test(api-client): check the derived problem schema list | Kiro CLI (ACP, driven by Claude Code) |
| 7eb8f58 | feat(checks): check api-client dependencies and refuse any mock | Kiro CLI (ACP, driven by Claude Code) |
| a32f231 | feat(api-client): add the client drift check | Kiro CLI (ACP, driven by Claude Code) |
| af6b966 | docs(spec): mark web-foundation tasks 7.5 and 7.6 done | Kiro CLI (ACP, driven by Claude Code) |
| 5416469 | feat(checks): refuse localhost in builds except one pinned library fallback | Kiro CLI (ACP, driven by Claude Code) |
| 5ac2836 | feat(design-arena): add the app shell | Kiro CLI (ACP, driven by Claude Code) |
| 1412601 | docs(spec): record the localhost allowlist and mark tasks 9.1 and 9.2 done | Kiro CLI (ACP, driven by Claude Code) |
| 1d28655 | refactor(arena-web): move the arena config build plugin into core | Kiro CLI (ACP, driven by Claude Code) |
| 5000f3b | feat(writing-arena): add the app shell | Kiro CLI (ACP, driven by Claude Code) |
| 895f8fb | test: retry temp folder removal so Windows file locks cannot fail cleanup | Kiro CLI (ACP, driven by Claude Code) |
| 03ba64b | build(workspace): run package tests one at a time | Kiro CLI (ACP, driven by Claude Code) |
| 7eab9c0 | docs(spec): split the side and verdict seeds | Kiro IDE |
| b4c45d8 | docs(spec): add budget reservation table and micro-USD amounts | Kiro IDE |
| e6edd33 | docs(spec): require NOT VALID for ALTER TABLE foreign keys | Kiro IDE |
| bfeecb2 | docs(spec): add poppy_public_state role for P7 rebuild reads | Kiro IDE |
| f921442 | docs(spec): serve P9 from ballot_reveals, restrict poppy_verdict to worker | Kiro IDE |
| b22a248 | docs(spec): reshape idempotency_keys to contract record shape | Kiro IDE |
| bae3a46 | docs(spec): unique index on fold_hash alone for task_bodies | Kiro IDE |
| df48784 | docs(spec): add SECURITY DEFINER function for retired task bodies | Kiro IDE |
| 1b6c05d | docs(spec): fix five contradictions in roles, accounts, consent and idempotency | Kiro IDE |
| 53d71dd | docs(spec): add round_deadline_extensions for one-time 24h extension | Kiro IDE |
| 102afcc | docs(spec): scope Req 18.6 build check to migration files only | Kiro IDE |
| a582f6c | docs(spec): keep IAM mappings out of migrations, add arn:aws check | Kiro IDE |
| 8fa95ca | docs(spec): record open review items 12, 14, 15 | Kiro IDE |
| 62a9ea9 | docs(spec): drop the Req 18.6 name check | Kiro IDE |
| 9dcfaad | docs(spec): record budget settlements as append-only rows | Kiro IDE |
| 926d4ba | docs(spec): mark web-foundation tasks 9.3 and 9.4 done | Kiro CLI (ACP, driven by Claude Code) |

## Not listed above (Dec 3 and 4)

| Commit | Subject | Written by |
|---|---|---|
| fe4b9a7 | docs(kiro): list every commit on main in the authorship ledger | other (Claude Code, Stephen's session) |
| f3f4d27 | docs: state the measured Kiro and Claude Code split in the README | other (Claude Code, Stephen's session) |
| 15c0649 | docs(spec): mark vote-ui tasks 1 to 4 done | Kiro CLI (ACP, driven by Claude Code) (Kiro's task runner set the marks) |
| bfeacd6 | docs(spec): add the vote-ui Kiro spec metadata | Kiro CLI (ACP, driven by Claude Code) |
| 74715e3 | docs(spec): mark vote-ui tasks 5 to 13 done | Kiro CLI (ACP, driven by Claude Code) (Kiro's task runner set the marks) |
| b3eea27 | docs(kiro): add the authorship ledger for the db and api branches | other (Claude Code, Stephen's session) |
| 71c263b | docs(kiro): add the run guide commit to the authorship ledger | other (Claude Code, Stephen's session) |
| be80fff | docs(kiro): list the guard and test-database commits in the authorship ledger | other (Claude Code, Stephen's session) |
| d880c59 | docs(kiro): add the infra commit to the authorship ledger | other (Claude Code, Stephen's session) |
| dcae75c | docs(kiro): add the DSQL adapter and infra fix to the authorship ledger | other (Claude Code, Stephen's session) |
| 10b0545 | docs(kiro): add the Secrets Manager database change to the authorship ledger | other (Claude Code, Stephen's session) |
| a928511 | docs(kiro): add the secret ARN and cold-start secret commits to the authorship ledger | other (Claude Code, Stephen's session) |
| d33add8 | docs(kiro): add the Vercel deploy script to the authorship ledger | other (Claude Code, Stephen's session) |
| a6f3afd | docs(kiro): add the web/foundation and vote-ui commits to the authorship ledger | other (Claude Code, Stephen's session) |
| 46a9ffd | test(arena-web): run the Join code property over the base64url alphabet the API issues | other (Claude Code, Stephen's session) |
| 774599f | docs(kiro): add the infra follow-up commits to the authorship ledger | other (Claude Code, Stephen's session) |
| d75e844 | docs(kiro): add the model-runner commits to the authorship ledger | other (Claude Code, Stephen's session) |
| 329f117 | chore(secrets): ignore the runner's fake AWS key test fixture in gitleaks | other (Claude Code, Stephen's session) |
| 2e78568 | docs(kiro): add PRs 15 to 21 to the authorship ledger | other (Claude Code, Stephen's session) |
| f9c3f50 | docs(kiro): add PR 22, the judge door, to the authorship ledger | other (Claude Code, Stephen's session) |
| 700bc58 | fix(runner): reserve one previous max_tokens for every {{previous}} in a step | Kiro CLI (ACP, driven by Claude Code) |
| be26aad | docs(spec): record the runner hardening and its known limits in the model-runner design | Kiro CLI (ACP, driven by Claude Code) |
| c7f7f02 | feat(db): let the round operation role lock the budget cap row but never change the cap (0162, 0163) | Kiro CLI (ACP, driven by Claude Code) |
| e69bb44 | fix(runner): read spend and open reservations in one statement under the cap lock | Kiro CLI (ACP, driven by Claude Code) |
| edc3cbf | fix(runner): make resume safe: unknown outcomes block, identities and billing modes are checked | Kiro CLI (ACP, driven by Claude Code) |
| d1c12ee | docs(kiro): add seed-invitations to the authorship ledger | other (Claude Code, Stephen's session) |
| 9838c5c | feat(arena-web): keep both outputs after a practice vote, labeled Workflow and Plain model | Kiro CLI (ACP, driven by Claude Code) |
| 6254c24 | fix(hooks): run dsql-lint's main on Windows too | Kiro CLI (ACP, driven by Claude Code) |
| 784a1ff | feat(api): read the seat hold time from SEAT_TTL_MS, one minute to 24 hours | Kiro CLI (ACP, driven by Claude Code) |
| fb6e08d | docs(kiro): add the seat hold infra commits to the authorship ledger | other (Claude Code, Stephen's session) |
| 77f031c | feat(arena-web): say what poppy does on the home screen and link the judge door | Kiro CLI (ACP, driven by Claude Code) |
| 07404d7 | docs(kiro): add the plan status note to the authorship ledger | other (Claude Code, Stephen's session) |
| b3f1bce | docs(kiro): add the task-list note fix to the authorship ledger | other (Claude Code, Stephen's session) |
| baedae1 | docs: refresh the README for the judge door, ten specs, and measured test counts | other (Claude Code, Stephen's session) |
| 0d3e058 | fix(api): stop an idle-connection error from crashing the API process | Kiro CLI (ACP, driven by Claude Code) |

This file itself: other (Claude Code).

What the Kiro IDE also wrote on these branches before they were cut: the data-model spec fixes
merged in PR 9 (requirements, design and steering edits).

## PR 34 (fixes from the Codex review) and later ledger commits

| Commit | Subject | Written by |
|---|---|---|
| 5c88a6f | fix(arena-web): keep judge and voter sessions in separate slots; a link with a code shows the form | Kiro CLI (ACP, driven by Claude Code) |
| 9f5c267 | fix(arena-web): practice reads the judge session and never replays an answered pair | Kiro CLI (ACP, driven by Claude Code) |
| c98b50e | fix(arena-web): key the seat reveal by session so a new voter never sees the previous picks | Kiro CLI (ACP, driven by Claude Code) |
| 1a8f40f | fix(api): pick practice workflow arms only from the round's registered workflow versions | Kiro CLI (ACP, driven by Claude Code) |
| a8e5149 | docs(kiro): add the ledger completion commits to the ledger | other (Claude Code, Stephen's session) |
| a583f06 | docs(kiro): add the uptime check to the authorship ledger | other (Claude Code, Stephen's session) |
| fbd1bd8 | docs: refresh the README authorship split and property counts up to d96fee6 | other (Claude Code, Stephen's session) |
| 205395a | docs(kiro): replace garbled ellipses in the ledger's shortened subjects | other (Claude Code, Stephen's session) |
| 53c0a77 | docs(kiro): add PR 34 and the later docs commits to the authorship ledger | other (Claude Code, Stephen's session) |
| 4238aa0 | fix(arena-web): never retry 4xx API problems so a finished practice set answers at once | Kiro CLI (ACP, driven by Claude Code) |
| 9603d0e | feat(arena-web): show a Continue voting link on Join when a voter session is stored | Kiro CLI (ACP, driven by Claude Code) |
| c9e61e2 | docs(kiro): add the e13 Kiro commits and the previous ledger commit to the ledger | other (Claude Code, Stephen's session) |
| 8d4123e | docs: add the Devpost write-up images (real screens, how it works, architecture, Kiro, Verify, numbers) | other (Claude Code, Stephen's session; diagrams by a Claude Code subagent) |
| cf9a414 | fix(app-design): drop the store claim from the design arena status line | Kiro CLI (ACP, driven by Claude Code) |
| 8cd1f8f | docs: label the dsql-lint check as a CI guard in the write-up images; it never fired inside Kiro | other (Claude Code, Stephen's session) |
| 9c6b622 | docs(kiro): add the image label fix to the ledger | other (Claude Code, Stephen's session) |
| a50f41f | docs: correct the property check count to 262 fc.assert calls in 86 test files | other (Claude Code, Stephen's session) |
| e2c7eab | docs(kiro): add the property count fix and the previous ledger commit to the ledger | other (Claude Code, Stephen's session) |
| b114b96 | ci: store each counted round's verdict automatically once all 4 seats fill | other (Claude Code, Stephen's session) |
| ef4fe0d | docs(kiro): add the auto-verdict job and the previous ledger commit to the ledger | other (Claude Code, Stephen's session) |
| cace425 | feat(kiro): add the claims-auditor custom agent with the read-only fetch MCP server | other (Claude Code, Stephen's session) |
| 399a6e8 | docs(kiro): add the claims audit Kiro wrote with the claims-auditor agent | Kiro CLI (ACP, custom agent claims-auditor with the fetch MCP server, driven by Claude Code) |
| ede09fc | docs: update the README's live numbers, hook note and custom agent line | other (Claude Code, Stephen's session) |
