# Authorship ledger

Who wrote each commit's content. Categories (PLAN.md 1.11): Kiro IDE, Kiro CLI, human, other.
"Other" here means Claude Code, an agent outside Kiro. Work done through another harness does not
count as Kiro use, so it is listed separately and never claimed as Kiro work.

This page covers the db/migrations and api/vote-loop branches (PRs 10 and 11). Earlier commits
on main are not yet listed.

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
| b69e955 | chore(secrets): ignore the runner's fake AWS key test fixture in gitlâ€¦ | other (Claude Code, Stephen's session) |
| a7dae60 | docs(spec): replace em and en dashes in the model-runner design so thâ€¦ | other (Claude Code, Stephen's session) |
| c6dada2 | feat(ui): add the page frame with paper filling the viewport and phonâ€¦ | Kiro CLI (ACP, driven by Claude Code) |
| 10a198a | fix(arena-web): show focus rings for keyboard users only | Kiro CLI (ACP, driven by Claude Code) |
| 7a3a3fa | feat(arena-web): add the landing frame with a live status line from /â€¦ | Kiro CLI (ACP, driven by Claude Code) |
| 774d225 | feat(arena-web): add the bloom wordmark footer | Kiro CLI (ACP, driven by Claude Code) |
| a8e2978 | feat(arena-web): draw the verdict interval as a labeled bar | Kiro CLI (ACP, driven by Claude Code) |
| 103e9f3 | feat(arena-web): label the vote panes Left (1), Right (2) and T, and â€¦ | Kiro CLI (ACP, driven by Claude Code) |
| f1d8b54 | feat(arena-web): add our own ghost mark to empty states and the invitâ€¦ | Kiro CLI (ACP, driven by Claude Code) |
| 9ad9ef0 | test(arena-web): draw Join codes as the 22-character base64url codes â€¦ | other (Claude Code, Stephen's session) |
| ec83c5b | docs(spec): add the ui-polish spec with its seven tasks done | Kiro CLI (ACP, driven by Claude Code) |
| fb8680e | docs(spec): add the ui-polish Kiro spec metadata | Kiro CLI (ACP, driven by Claude Code) |
| b677ec8 | docs(spec): replace em and en dashes in the ui-polish spec so the CI â€¦ | other (Claude Code, Stephen's session) |
| ad3a9a7 | chore(secrets): ignore the runner's fake AWS key test fixture in gitlâ€¦ | other (Claude Code, Stephen's session) |
| 148f570 | feat(db): add judge invitations and a hashed judge session token (migâ€¦ | Kiro CLI (ACP, driven by Claude Code) |
| e56305d | feat(contract): add the practice routes, the seat reveal and arenaKinâ€¦ | Kiro CLI (ACP, driven by Claude Code) |
| c454d4b | feat(api): redeem judge invitations into judge sessions that only reaâ€¦ | Kiro CLI (ACP, driven by Claude Code) |
| ea0776f | feat(api): serve practice pairs that advance per judge, and record prâ€¦ | Kiro CLI (ACP, driven by Claude Code) |
| 7b8d092 | feat(api): add the seat reveal route, available only once the round hâ€¦ | Kiro CLI (ACP, driven by Claude Code) |
| 9ee6d0f | feat(api): return arenaKind on each arena so each app shows only its own | Kiro CLI (ACP, driven by Claude Code) |
| 49f8add | feat(api): seed a retired practice task set and single-use judge codes | Kiro CLI (ACP, driven by Claude Code) |
| 24529e8 | test(api): prove judge ballots never reach counted state and every prâ€¦ | Kiro CLI (ACP, driven by Claude Code) |
| 8f431c1 | docs: add the practice and judge door guide | Kiro CLI (ACP, driven by Claude Code) |
| 565ed3d | docs(spec): add the practice spec (judges only; X3 advances per judgeâ€¦ | Kiro CLI (ACP, driven by Claude Code) |
| ef1fc72 | docs(spec): replace em and en dashes in the practice spec so the CI dâ€¦ | other (Claude Code, Stephen's session) |
| a0e8d0d | test(contract): build app folder names at runtime so core/ never spelâ€¦ | other (Claude Code, Stephen's session) |
| 3fc90f3 | chore(api-client): regenerate the Orval client for the practice routeâ€¦ | other (Claude Code ran the pinned Orval generator; no hand edits) |
| c3d2a52 | fix(arena-web): show each app only its own arena now that the API alwâ€¦ | other (Claude Code, Stephen's session) |
| 7a14d4d | test(api): give each practice fixture task body its own fold_hash | other (Claude Code, Stephen's session) |
| aa18e86 | test(api): match the reveal property to the seat rule the API enforces | other (Claude Code, Stephen's session) |
| 67123fb | docs: add the README with live links, what is real, the architecture â€¦ | other (Claude Code, Stephen's session) |
| e9d5ba5 | docs: refresh the README numbers after the practice runs (74 outputs,â€¦ | other (Claude Code, Stephen's session) |
| b741837 | feat(api): add seed-practice to attach a practice set and judge codesâ€¦ | other (Claude Code, Stephen's session) |
| 56808b0 | docs: state the Kiro features, Claude glue rule as it was actually applied | other (Claude Code, Stephen's session) |
| 115f77e | chore: make .env.example list exactly the variables the code reads | other (Claude Code, Stephen's session) |
| 4af7da8 | docs: record that the practice database tests ran and pass in CI, and what CI caught first | other (Claude Code, Stephen's session) |
| c12e2c8 | feat(arena-web): read ?code= and ?round= from the raw query so a codeâ€¦ | Kiro CLI (ACP, driven by Claude Code) |
| e62011e | feat(arena-web): add the judge door: a judge code opens practice, andâ€¦ | Kiro CLI (ACP, driven by Claude Code) |
| ea698db | feat(arena-web): wire the seat reveal page to the reveal route: pendiâ€¦ | Kiro CLI (ACP, driven by Claude Code) |
| 87710b4 | feat(arena-web): add the practice screen with an instant, text-only râ€¦ | Kiro CLI (ACP, driven by Claude Code) |
| 45f0b28 | feat(arena-web): Finish after the last vote, Left/Right/Tie labels wiâ€¦ | Kiro CLI (ACP, driven by Claude Code) |
| ac688ff | build(apps): add a dev script and a Vite /v1 proxy so local dev is saâ€¦ | Kiro CLI (ACP, driven by Claude Code) |
| 82da2c1 | test(apps): add Playwright e2e that never casts a counted ballot agaiâ€¦ | Kiro CLI (ACP, driven by Claude Code) |
| 501e2de | docs(spec): add the judge-door spec with its tasks done | Kiro CLI (ACP, driven by Claude Code) |
| afda54f | Merge main into docs/preflight (.env.example resolved) | other (Claude Code, Stephen's session) |
| 657b8a3 | build(infra): pass the seatTtlMs context to the API as SEAT_TTL_MS | other (Claude Code, Stephen's session) |
| bebc981 | build(infra): hold a voter's seat for 2 hours on the deployed API | other (Claude Code, Stephen's session) |
| 66483c0 | feat(api): add seed-invitations to create spare single-use voter codes | other (Claude Code, Stephen's session) |
| 35779d8 | docs: say at the top of the plan files that their status marks were not kept up to date | other (Claude Code, Stephen's session) |
| a90c74c | docs: fix the task-list status note; those lists carry no TODO marks | other (Claude Code, Stephen's session) |
| 585546b | ci: check the deployed apps twice a day through judging, read only | other (Claude Code, Stephen's session) |

This file itself: other (Claude Code).

What the Kiro IDE also wrote on these branches before they were cut: the data-model spec fixes
merged in PR 9 (requirements, design and steering edits).
