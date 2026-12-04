# poppy: team plan

> **Status note (Dec 4).** This is the plan we wrote on Nov 22 and 23. We did not keep its status marks up to date, so the TODO marks do not show what was built. What shipped is in README.md ("What's real") and, commit by commit, in docs/kiro/AUTHORSHIP.md. Some planned rows were not built: payments, sign-in (auth, Turnstile, Clerk), the poppy power, .kiro/settings/mcp.json, AGENTS.md, the rematch spec and the stage-one check script.

poppy: real people vote blind on AI workflow outputs against the plain model. A workflow that loses cannot be sold.

**Team.** Stephen: front end. Deem: back end. Kiro's own agent writes the product features; a founder drives it, reads every diff and approves each commit. Claude Code writes deploy glue and some fixes (rule 1). Every commit is one logical change, and docs/kiro/AUTHORSHIP.md names who wrote each one.

**Status codes.** `DONE` `WIP` `TODO` `BLOCKED` `CUT`. **Tiers.** T1 = the core loop and its proof, T2 = the extra layer, T3 = stretch. Human-only steps (accounts, money, consent, sign-ins) are tracked privately.

---

## 2. Rules every row follows

1. **Kiro's own agent writes the product features**: specs, product code and their tests. On 2026-12-03 Stephen set "Kiro features, Claude glue": Claude Code may write deploy config, CI, scripts and seed tooling directly, and on the last night it also fixed tests and fixtures that CI caught. Every such commit is listed as other (Claude Code) in docs/kiro/AUTHORSHIP.md. Rules s.4: "Insufficient use of Kiro will result in disqualification at the Judges' sole discretion." Credits FAQ: "Work done through another harness doesn't count as using Kiro for this hackathon." (SOURCED PATTERN.md 8b, verified 2026-11-21.)
2. **Claude and Codex research, plan, review and test**, apart from the glue in rule 1. Each review finding on product code becomes a Kiro task. The global "Codex builds in parallel" lane rule (2026-11-18) is SUSPENDED for this project in writing, because work through another harness does not count. Grok and Gemini are review lenses only.
3. **Every commit is atomic: one logical change per commit, every single one** (Stephen, 2026-11-23, repeated in this run's request). Never bundle a status change with code. Never bundle two spec tasks. Stage named paths only, never `git add -A`. After each commit, check what it holds: `git show --stat HEAD`. Push after every commit or every short run of commits.
4. **Batch PRs keep the commits separate.** One branch per change; at most one open batch PR per lane; merge with a merge commit, never squash, never rebase-merge (both destroy or rewrite the separate commits). Fix a red batch forward with a new commit. Never force-push. (Global rule 2026-11-21.)
5. **Every commit message and every committed file is public on Thu Dec 3.** We never rewrite history, so a bad line written tonight is public in ten days. Commit messages, branch names, PR titles and PR bodies stay neutral: no rival names, no prize strategy, no judge notes, no private paths, no personal data.
6. **No mock or hard-coded data on the judged path.** Every judge-facing number comes from the database, the public export or a generated fact file. Seeded data is labelled where it is seen, and the seed creates zero votes. No invented vote, user, quote or result, ever.
7. **$50 lifetime cap on runtime model spend** (Stephen, 2026-11-22: "keep 50$ for now"). Batch first, one request per run, no live runs in the judged deploy unless the cap allows. A preflight refuses judged runs above $50. Raising it is a paid-usage ask.
8. **Stripe test mode only.** `sk_live_` never appears anywhere. A TEST MODE label sits on every payment screen.
9. **Everything wired front to back on the deployed URL.** A feature is named on a judged surface only after it ran there. Wired or cut.
10. **Paid usage needs Stephen's yes first** (Kiro Pro, Actions minutes, Neon paid, model cap, domain, LLC). GitHub budgets stay at $0 with stop usage until he approves a number.
11. **Timestamps in Notes come from the clock** (`date` or `Get-Date -Format o` in the same command), never typed.
12. **No em dashes, en dashes or curly quotes** in any file, commit message or PR body. A bare CI gate checks it.

---


## 5. Phases and tasks

Columns: `# | Task | Files | Owner | T | Deps | Accept | Date | Vis | Status`. Phase 7 drops Files; Phase 8 drops Files and T. Rows marked `X` in the id are PRIV and never go to the repo.

### Phase 0: decisions (resolved stack and adopted calls)

TECH-AND-SPONSORS.md section 6 resolved six conflicts between the stack lanes. Each is used as recommended and marked `CONFLICT-RESOLVED`. Founders may overrule; the contract and the rating engine are the two that are costly to change later.

_(table kept in the private plan)_

Open questions (each has an owner and a date):

- [ ] **Q1** Domain name (blocks SES, OAuth redirect, passkey id, website). S, Tue Nov 24.
- [ ] **Q2** Repo PLAN.md: commit the neutral PUB-row copy of this file (recommended), drafted with Claude and disclosed in field 29623? S + D, Mon Nov 23.
- [ ] **Q3** Task-file name in the repo: `DEEM_TASKS.md` (COVERAGE.md) or another name Deem prefers. D, Tue Nov 24.
- [ ] **Q4** CI on PLAN.md-only commits while private (minutes are metered on a private repo): recommended `paths-ignore` for `PLAN.md` and `*_TASKS.md`, judging main by the newest code commit. S, Tue Nov 24 (section 12).
- [ ] **Q5** AWS account ids in the repo (CDK context, role ARNs): recommended none in files; role ARN as a repo variable; `cdk.context.json` reviewed before commit. D, Wed Nov 25.
- [ ] **Q6** Seat plan: 40 seats (20 tasks x 8 ballots) with a pre-registered switch to the 25-seat plan if the practice finish rate is under a number set Wed Nov 25. S + D, Wed Nov 25.
- [ ] **Q7** Deem's Kiro route until his code lands: Stephen drives Deem's specs on Stephen's account and Deem reviews (recommended), or Deem's own free allowance (amount NOT VERIFIED). Sharing one login between two people: NOT VERIFIED against Kiro's terms; do not do it without checking. S + D, Tue Nov 24.
- [ ] **Q8** Node 24 locally: the PC has Node 22.23.5 (MEASURED). Install Node 24 or pin engines to the Lambda runtime and test on 22. D, Tue Nov 24.
- [ ] **Q9** Each founder's single Kiro sign-in method (Google or GitHub, never Identity Center for credits). S + D, Mon Nov 23.

### Human-only steps (agents cannot do these)

Rule: every human step is dated at least 48 hours before the step it blocks. `LATE` means that 48-hour window is already gone today; do it now and expect the dependent step to tighten.

_(table kept in the private plan)_

### Phase 1: Kiro setup and repo bootstrap (Mon Nov 23 to Sat Nov 28)

| # | Task | Files | Owner | T | Deps | Accept | Date | Status |
|---|---|---|---|---|---|---|---|---|
| 1.1 | Session 1 steering: product, tech, structure, design, evidence, git (KIRO-SESSION-1.md) | `.kiro/steering/*.md` | K(S) | T1 | human step, D2, D4 | Six files; first 3 bytes of each are `---`; six commits, each touching one file (`git log --stat`); grep finds no em dash and no reference-site name; session recorded | Mon Nov 23 | TODO |
| 1.2 | Repo hygiene: `.gitignore` (never ignores `.kiro/`), `.kiroignore`, `.env.example` with placeholder names only, README skeleton, neutral AGENTS.md | root files | K(S) | T1 | 1.1 | `git check-ignore .kiro` prints nothing; gitleaks clean; one commit per file | Mon Nov 23 to Tue Nov 24 | TODO |
| 1.3 | Domain steering, written before each layer's spec: `vote-integrity`, `api-contract`, `database`, `payments`, `infra`, `auth`, `testing` (never weaken a property), `writing`, `core-boundary`, `new-arena` (auto), `judge-tour` (manual). Total steering at most 17 files and under 100,000 characters | `.kiro/steering/` | K(D) / K(S) | T1 | 1.1 | File count and `wc -c` total recorded; the IDE flags none as "could not fully use" | Tue Nov 24 to Sat Nov 28 | TODO |
| 1.4 | `.kiro/settings/mcp.json` written by a human and logged as human-authored in the authorship ledger (1.11) (the agent is denied writes there): Chrome DevTools, AWS IaC, Aurora DSQL, Stripe (sandbox), docs; `${VAR}` only | `.kiro/settings/mcp.json` | D | T1 | D15, D7 | Tools listed in the IDE; gitleaks clean | Tue Nov 24 | TODO |
| 1.5 | Powers installed and used for real: Aurora DSQL, `aws-infrastructure-as-code`, Stripe (sandbox) | `docs/kiro/KIRO-USAGE.md` row each | K(D) | T1 | human step, 1.4 | Each activates on its keyword in a recorded session | Tue Nov 24 to Thu Nov 26 | TODO |
| 1.6 | Hooks, each a real chore, each `node <script>.mjs`, each tripped once and logged: `contract-sync`, `guards` (block `sk_live_`, block `.env*` writes, rewrite live runner calls to `--dry-run`, block the sealed-task path), `wire-new-arena`, `kiro-index` (Stop), `tests-after-task`, `dsql-lint`, `session-brief`, `restore-rules` | `.kiro/hooks/`, `scripts/hooks/`, `docs/kiro-hook-log.md` | K(D) + K(S) | T1 | 1.3 | One log line per hook run; each guard seen to block once in a recorded session | Tue Nov 24 to Sat Nov 28 | TODO |
| 1.7 | Custom agents: `poppy-reviewer` (a different model, cannot write), `arena-builder` (cannot write `core/`), `contract-guard`, `test-auditor`, `a11y-reviewer`, `ui-builder`; resources listed | `.kiro/agents/` | K(D) / K(S) | T1 | 1.3 | `/agent` lists them; one real reviewer finding acted on and recorded | Sat Nov 28 | TODO |
| 1.8 | Workflows: `arena-feature`, `orchestration-experiment`; one real run with its credit readout | `.kiro/workflows/` | K(S) / K(D) | T2 | 1.7 | Validation passes; run recorded | Sat Nov 28 | TODO |
| 1.9 | Skills: `new-arena` (scaffolds an arena from core), `blind-audit`; each SKILL.md under 30,000 characters | `.kiro/skills/` | K(S) | T1 | 2.6 | Skill activates by name in a recorded session | Sat Nov 28 | TODO |
| 1.10 | poppy's own power with read-only tools (`get_listing`, `get_verdict`) | `powers/poppy/` | K(S) | T2 | 3.13 | Installed from the folder and activated on camera; the judge door prints a real exchange or says observed-run only (6.20 R6) | Tue Dec 1 | TODO |
| 1.11 | Kiro evidence kit: `docs/kiro/KIRO-USAGE.md`, authorship ledger (per commit: Kiro IDE, Kiro CLI, human, other), credits per spec, primary session ids | `docs/kiro/` | S + D; C audits daily | T1 | 1.1 | Ledger covers every commit on main | from Mon Nov 23 | TODO |
| 1.13 | CI skeleton: lint, typecheck, unit and property tests, contract drift, gitleaks, no-dash gate, `publish-guard` (5.20); `ubuntu-24.04`; gates run bare | `.github/workflows/ci.yml` | K(D) | T1 | 1.2 | First PR: every job green on the runner chosen in TECH-DELTA rank 1 (hosted jobs are refused on private repos today; self-hosted WSL runner until the flip, decided Tue Nov 24); check-run count at least the jobs defined | Tue Nov 24 | TODO |
| 1.14 | Stage-one check script: `/.kiro` at root and tracked; license detected; two app folders importing one core; deployed URLs serve real content; video public and under 3:00 | `scripts/stage-one.mjs` | K(S) | T1 | 1.13 | Proven red on a planted failure, green on main | Tue Dec 1 | TODO |
| 1.15 | Kiro CLI used for real: `/spec run` on small specs, requirements analysis, `/config` as a one-screen proof | `docs/acceptance/cli/` | K(D) / S | T1 | human step | Sessions saved as narrow excerpts | Sat Nov 28 | TODO |
| 1.16 | Spec-against-vibe experiment: one small feature both ways, credits, minutes and tests measured once | `docs/kiro/spec-vs-vibe.md` | K(S) | T2 | 1.8 | Table with measured numbers | Tue Dec 1 | TODO |
| 1.17 | Event-era Kiro features used where they fit, each with a file path, or recorded as not used with a reason: Workflows, Memory, sandbox and `/autonomous`, Approve for me, CLI 3.0, Android cloud sessions, Kiro Web | `docs/kiro/KIRO-USAGE.md` | S + D; C audits | T2 | 1.11 | Every feature has a row | Mon Nov 30 | TODO |
| 1.18 | "Kiro surprised us" log kept from day 1 (date, what happened, file) | `docs/kiro/SURPRISES.md` | S + D | T2 | 1.1 | At least one real entry before the film | from Mon Nov 23 | TODO |
| 1.19 | Repo PLAN.md (PUB rows, neutral) committed by Stephen as its own commit; task-file copies per Q3 | `PLAN.md`, `*_TASKS.md` | S | T1 | Q2 | One commit touching only those files | Mon Nov 23 | TODO |

### Phase 2: the shared contract, frozen first (Tue Nov 24 to Wed Nov 25)

| # | Task | Files | Owner | T | Deps | Accept | Date | Status |
|---|---|---|---|---|---|---|---|---|
| 2.1 | Spec `api-contract` (Design-First): every route, schema and problem type before code; both founders review | `.kiro/specs/api-contract/` | K(D); S reviews | T1 | 1.3 | Three spec files; requirements analysis run; both sign off in Notes | Tue Nov 24 | TODO |
| 2.2 | Contract package: Zod to `openapi.json`; problem types; `/v1` additive only; `requestId` on every response | `core/packages/contract/` | K(D) | T1 | 2.1 | Regenerate, then `git diff --exit-code` is clean | Tue Nov 24 | TODO |
| 2.3 | Generated client and mocks for both apps | `core/packages/api-client/` | K(S) | T1 | 2.2 | `tsc --noEmit` passes in both apps | Wed Nov 25 | TODO |
| 2.4 | Contract CI gates: oasdiff breaking check; every 4xx and 5xx body validates as a Problem | `.github/workflows/ci.yml` | K(D) | T1 | 2.2, 1.13 | A planted breaking change goes red | Wed Nov 25 | TODO |
| 2.5 | Spec `data-model` (Design-First): tables of TECH 6.7, access patterns, DSQL rules (one DDL per step, `CREATE INDEX ASYNC`, 3,000-row write cap, retries, no triggers) | `.kiro/specs/data-model/`, `core/packages/db/` | K(D) | T1 | 2.1 | Spec approved before any migration runs | Tue Nov 24 to Wed Nov 25 | TODO |
| 2.6 | Arena config contract: arena id, task-set reference stored outside the repo, output schema, renderer, rubric; API generic over `arenaId` | `core/packages/contract/arena.ts` | K(D) + K(S) | T1 | 2.1 | Both apps register through it | Wed Nov 25 | TODO |
| 2.7 | UI test-id contract: e2e tests assert `data-state`, never color or copy | `core/packages/arena-web/testids.ts` | K(S) | T1 | 2.3 | Id list referenced by the e2e specs | Wed Nov 25 | TODO |
| 2.8 | Shared contracts table (section 10) filled with file paths | `PLAN.md` | S + D | T1 | 2.2 to 2.7 | Every row names a path | Wed Nov 25 | TODO |

**CHECKPOINT Wed Nov 25 noon:** both app shells compile against the generated client and the mocks serve every route in development only. Mocks never ship: 5.7 also asserts the deployed origin serves no `mockServiceWorker.js` and every judge-path response comes from the API.

### Phase 3: core engine and back end (Deem's lane; Kiro writes it)

| # | Task | Files | Owner | T | Deps | Accept | Date | Status |
|---|---|---|---|---|---|---|---|---|
| 3.1 | Spec `arena-core` (Requirements-First, "Make all tasks required"): blinding, seeded side assignment, seats and ballots, idempotent vote record, tally from full history, evidence classes, completion rule, held-out isolation, exclusion by seat | `.kiro/specs/arena-core/`, `core/packages/engine/` | K(S) tonight, K(D) after; D reviews | T1 | 1.1 | Properties green at numRuns at least 100, each linked to a requirement; a real red-then-fixed counterexample recorded only if one happens | start Mon Nov 23; green Tue Nov 24 | TODO |
| 3.2 | Spec `rating-engine`: Bradley-Terry fit, task-clustered bootstrap, gate (2.5th percentile above plain), snapshot; properties order-free, position-free, monotone | `.kiro/specs/rating-engine/`, `core/packages/engine/` | K(D) | T1 | 3.1 | Properties green; timing at launch size re-measured | Tue Nov 24 to Wed Nov 25 | TODO |
| 3.3 | `gate-calibration`: rerun the gate simulation under the 10% pilot-wide target; set the threshold | `core/tools/gate-sim/`, `docs/PREREGISTRATION.md` | K(D) | T1 | 3.2, D16 | Simulated pilot-wide false listing at or under 10%; reported as an estimate | Wed Nov 25 | TODO |
| 3.4 | Database spike (about 2 h): one DSQL cluster, 3-table migration, Lambda without VPC inserts a vote and debits a ledger with `FOR UPDATE` and retry, two concurrent debits show one 40001 and the retry wins; exit rule to Neon | `docs/acceptance/db-spike/` | K(D) | T1 | human step, human step | Each step logged, or the switch recorded as a decision | Tue Nov 24 or Wed Nov 25 | TODO |
| 3.5 | Migrations with the `dsql-lint` hook; deletion protection set | `core/packages/db/migrations/` | K(D) | T1 | 3.4, 2.5 | Lint green; applied in dev | Wed Nov 25 | TODO |
| 3.6 | Spec `identity-and-vote-integrity`: study identities, single-use invites, seats, re-issue at 48 h, deadline and one extension, evidence classes, Turnstile on guests; task `seat-completion` | `.kiro/specs/identity-and-vote-integrity/` | K(D) | T1 | 3.1, 2.5 | The 4-seat test round of TECH 6.19 passes | Wed Nov 25 | TODO |
| 3.7 | Spec `model-runner` (Design-First): `ModelClient`, Workflow Manifest, `arena-envelope`, `tool-sandbox`, batch submit and collect, results to S3 before the 29-day expiry, `maxRetries: 0` with a lint rule and a test | `.kiro/specs/model-runner/`, `core/packages/runner/` | K(D) | T1 | 2.6, human step | Envelope and tool-sandbox checks of TECH 6.19 pass | Wed Nov 25 to Thu Nov 26 | TODO |
| 3.8 | Spec `budget-ledger` with `budget-preflight`: one lifetime $50 cap across dev, prod and manual calls; reservations | `.kiro/specs/budget-ledger/` | K(D) | T1 | 3.7 | Property: reserved spend never exceeds $50; preflight prints the reserved total and refuses above the cap | Thu Nov 26 | TODO |
| 3.9 | `batch-reconcile`: the three drills (stub drops the reply; worker killed after a real 2-request create; stub returns 500 after accepting) | `core/services/worker/` | K(D) | T1 | 3.8 | Each drill: one batch, one charge, one result set, one create call, reservation intact | Thu Nov 26 | TODO |
| 3.10 | Spec `run-pipeline`: one durable function per evaluation; SQS live path with DLQ; idempotency in four places; fallback SQS fan-out | `.kiro/specs/run-pipeline/` | K(D) | T1 | 3.9, 5.1 | One real batch evaluation end to end in dev, cost in the ledger | Thu Nov 26 | TODO |
| 3.11 | Sealed-task commitments: hash-pinned test so "tasks the author had not seen" is checkable; no task body in the repo | `core/packages/engine/commitments.test.ts` | K(D) | T1 | human step | Hash test green; `git grep` finds no task body | Thu Nov 26 | TODO |
| 3.12 | Spec `workflow-manifest`: a creator submits a workflow in the Agent Skill folder format, versioned; a verdict is invalidated at the single write point when its workflow changes | `.kiro/specs/workflow-manifest/` | K(D) | T1 | 3.1 | Test: an edit after a pass clears the listing | Sat Nov 28 | TODO |
| 3.13 | Public verdicts and export: unauthenticated `GET /v1/verdicts` recomputes from stored votes; allowlisted export files; `verify` command; `export-recount` fixture | `core/services/api/`, `docs/COUNTING-RULES.md` | K(D) | T1 | 3.2, 3.6 | Fixture recounts to the hand-written numbers from a clean clone with no key; `curl` printed in README | Fri Nov 27 | TODO |
| 3.14 | `/v1/health`, `/v1/status`, `/health/db` with an evidence string per row, no secrets | `core/services/api/` | K(D) | T1 | 3.5 | Content check in CI | Wed Nov 25 | TODO |
| 3.15 | Observability: Powertools logs and metrics, retention on every log group, sampled traces | `core/infra/` | K(D) | T2 | 5.1 | Retention visible in the CDK diff | Fri Nov 27 | TODO |
| 3.16 | `retry-plan`: retry cutoff and assignments for 1 to 3 workflows (built and tested on the practice set; one attempt per workflow in the window per D16) | `.kiro/specs/arena-core/` tasks | K(D) | T2 | 3.6 | Dry run of each case on synthetic voters before the first counted round | Fri Nov 27 | TODO |
| 3.17 | Auth back end: one JWKS verifier, roles and teams, guest and judge sessions with Turnstile, rate limits; Clerk switch by the D6 day | `core/services/api/auth/` | K(D) | T1 | D6, human step | Role checks tested; guest mint capped | Sun Nov 29 | TODO |
| 3.18 | Spec `credits-ledger` and `credit-topup` (Quick): Checkout Session, webhook signature, event dedupe in the ledger transaction, refunds and disputes | `.kiro/specs/credits-ledger/` | K(D) | T1 | human step, 3.8 | Webhooks in any order with repeats give the same ledger (property); `stripe trigger` events reconcile | Sun Nov 29 to Mon Nov 30 | TODO |
| 3.19 | `spend-breaker`: `dynamic_work` flag, SQS mapping off, reserved concurrency 0, alarm flips the flag | `core/infra/`, `core/services/api/` | K(D) | T1 | 5.1 | The TECH 6.19 check passes on the dev stack | Mon Nov 30 | TODO |
| 3.20 | Spec `creator-payouts` (Design-First) with `settlement`, `run-settlement`, `showcase-gate`, `stored-result-sale` | `.kiro/specs/creator-payouts/` | K(D) | T2 | 3.18 | The TECH 6.19 and 6.20 checks pass in the sandbox | Tue Dec 1 | TODO |
| 3.21 | Spec `rematch`: scheduled re-run after a model change; off in the judged deploy; one capped manual trigger | `.kiro/specs/rematch/` | K(D) | T3 | 3.10 | Manual trigger works once in dev; prod schedule disabled | Tue Dec 1 | TODO |
| 3.22 | The first real bug gets a Bugfix Spec (never staged) | `.kiro/specs/<bug>/bugfix.md` | K(D) or K(S) | T1 | n/a | Current, expected and unchanged behaviour plus a property test | when it happens | TODO |

### Phase 4: the two apps, the judge door and the design pieces (Stephen's lane; Kiro writes it)

| # | Task | Files | Owner | T | Deps | Accept | Date | Status |
|---|---|---|---|---|---|---|---|---|
| 4.1 | Workspace and shared UI kit: pnpm + Turborepo; Tailwind v4, shadcn/ui, lucide; tokens and fonts from `design.md` (fonts self-hosted, OFL) | `core/packages/ui/` | K(S) | T1 | 1.1, D4 | Both apps build from one install | Tue Nov 24 | TODO |
| 4.2 | Spec `vote-ui` (Requirements-First): blind pair, server-randomized sides, keys 1 and 2, a tie button, reveal after the vote, 390 px phone layout, iframe focus; left-side rate measured | `.kiro/specs/vote-ui/`, `core/packages/arena-web/` | K(S) | T1 | 2.3, 2.7 | Playwright desktop Chromium and phone WebKit green; axe no serious or critical | Tue Nov 24 to Wed Nov 25 | TODO |
| 4.3 | Thin vote slice on the deployed dev URL: invite link, seat, 12 ballots, export, recount, on dry-run outputs | both | K(S) + K(D) | T1 | 4.2, 3.6, 5.1 | Stephen walks it on a phone and a laptop, logged out; stills saved | Wed Nov 25 night; latest Thu Nov 26 noon | TODO |
| 4.4 | Spec `design-arena` (Design-First): model HTML only on the separate outputs origin with a CSP sandbox header, parent `frame-src`, fixed viewport; `preview-boundary` test in Chrome, Safari and Firefox | `.kiro/specs/design-arena/`, `apps/design-arena/` | K(S) | T1 | 2.6, 5.1 | Scripts run, the canary logs zero requests; same-viewport stills recorded | Wed Nov 25 to Fri Nov 27 | TODO |
| 4.5 | "Verify" button recomputes the verdict in the browser from the public export | `core/packages/arena-web/` | K(S) | T1 | 3.13 | Same numbers as the door, from a signed-out browser | Fri Nov 27 | TODO |
| 4.6 | Launch-post arena (Quick Spec), 60-word cap, safe Markdown; built by `arena-builder`, which cannot write `core/` | `apps/writing-arena/` | K(S) | T1 | 4.4, 1.7 | `git diff --stat core/` empty for that run; XSS fixture renders inert | Sat Nov 28 | TODO |
| 4.7 | `new-arena` skill makes the chart practice arena on camera; labelled practice; never feeds a listing | `apps/chart-arena/` | K(S) | T2 | 1.9 | Skill run recorded; a test fails if `core/` contains an app word | Sat Nov 28 | TODO |
| 4.8 | Judge door `/judge`: 30 s, 2 min and 5 min itinerary; blind vote, reveal, how votes moved the verdict; caps; works with any mix of evaluation states (`judge-door-states`, R4); `judge-proof` L4 actions | `core/packages/arena-web/judge/` | K(S) + K(D) | T1 | 3.13, 4.3 | Incognito walk on phone and laptop on the deployed URL; the five state databases render | v1 Sat Nov 28; final Tue Dec 1 | TODO |
| 4.9 | Creator flow: submit a workflow, watch hidden-task runs, see the verdict and listing (or "not yet", framed as protecting buyers' money) | `core/packages/arena-web/creator/` | K(S) | T1 | 3.12 | e2e on the deployed URL with a second account | Sun Nov 29 | TODO |
| 4.10 | Auth UI: managed login (Google, email code if SES is granted, passkeys); sign-out; guest path | `core/packages/arena-web/auth/` | K(S) | T1 | 3.17, human step | e2e sign-in on the deployed URL | Sun Nov 29 | TODO |
| 4.11 | Buyer flow and store (test mode): listing card with wins, ballots, people, tasks, interval and recompute time; "How this was decided" page; free starter credits; "Buy credits (TEST MODE)"; sale gate refuses a workflow that did not earn it | `core/packages/arena-web/store/` | K(S) | T1 | 3.13, 3.18 | e2e; every number read from the API | Mon Nov 30 | TODO |
| 4.12 | Creator earnings page: Connect embedded onboarding and payouts on the sandbox | `core/packages/arena-web/earnings/` | K(S) | T2 | 3.20 | A sandbox transfer visible after a settled run | Tue Dec 1 | TODO |
| 4.13 | Labels: persistent TEST MODE pill, test card values beside the button, practice and seeded labels where seen; few words on working screens | all apps | K(S) | T1 | 4.11 | Checked in the 5.14 stills | Tue Dec 1 | TODO |
| 4.14 | Accessibility: WCAG 2.2 AA in every UI spec; axe in CI; Lighthouse performance and accessibility at 90 or more | CI | K(S) | T1 | 4.2 | Gate green | throughout | TODO |
| 4.15 | Landing frame (brief 10.2): sticky "poppy" band with a live status from the database, numbered index rows for workflows, 3 px ink rules, progress bar on landing only | `core/packages/arena-web/landing/` | K(S) | T2 | 4.11 | Stills at 1440 and 390 px; status number equals the API | Mon Nov 30 | TODO |
| 4.16 | Startup website on the domain: what poppy does, both founders, pricing, contact, link to the live app, Terms and Privacy for real voters' data | landing routes | K(S) | T1 | human step, 4.15 | Live URL content check; linked from both apps | Tue Dec 1 | TODO |
| 4.17 | Signature pieces, after GO/NO-GO, one spec each: `interval-bars` (T1), `intro-grid` (option B, cap 2.1 s), `bloom-wordmark`, `proof-story` (real runs only; not shipped without them) | `.kiro/specs/<piece>/` | K(S) | T1/T2 | GO/NO-GO, 1.1 | Each: stills at 1440 and 390 px; a reduced-motion run; axe 0 serious; Lighthouse at 90 or more; no layout shift from the intro | Sat Nov 28 to Tue Dec 1 | TODO |
| 4.18 | Methods and evidence page; README "For judges" table, one heading per criterion, file paths for every Kiro claim; numbers only from the fact sheet | `docs/`, `README.md` | K(S); Kiro's generator builds every number from the export, Claude audits | T1 | 1.11, 7.1 | An untagged number fails the build | Wed Dec 2 | TODO |
| 4.19 | PWA manifest per arena and QR handoff for phone voting | apps | K(S) | T2 | 4.2 | Lighthouse installable check | Tue Dec 1 | TODO |
| 4.20 | Halloween skin: "Lights out" and "Trick or treat?" copy; an original ghost of our own drawing, never the Kiro ghost, logo or wordmark | apps | K(S) | T2 | 4.17 | Stills reviewed | Tue Dec 1 | TODO |
| 4.21 | Analytics: PostHog cookieless, replay off (only if Stephen signs up, human step) | apps | K(S) | T3 | human step | No cookie set (test) | Mon Nov 30 | TODO |

**GO/NO-GO Fri Nov 27 noon:** stored real outputs for the design arena, the deployed URL serves a blind pair, a vote, the reveal and a recount, logged out, and the pre-registration is committed. If red: freeze features, fix the loop, T2 waits.
**GO/NO-GO 2 Mon Nov 30:** a creator enrolls, runs go on hidden tasks, real people vote, the verdict lists or refuses, the sale gate works in test mode, all on the deployed URL. Green: Crew app option A. Red: option B, and every free hour goes to the loop.

### Phase 5: deploy, CI against the deployed URL, hardening

| # | Task | Files | Owner | T | Deps | Accept | Date | Status |
|---|---|---|---|---|---|---|---|---|
| 5.1 | Spec `platform-infra` (CDK): CloudFront + S3 with OAC, HTTP API, arm64 Lambdas, durable function, SQS, Scheduler, SSM, alarms; `host-routing`, `origin-boundary` | `.kiro/specs/platform-infra/`, `core/infra/` | K(D) | T1 | D15, human step | Deployed by CI only; every origin refuses a request without the header and the CloudFront control returns 200 | Wed Nov 25 | TODO |
| 5.2 | GitHub OIDC deploy roles; environments dev, prod, judged; role ARN as a repo variable (Q5) | `.github/workflows/deploy-*.yml` | K(D); S does the console step | T1 | 5.1 | Deploy from CI; no long-lived AWS keys in GitHub | Wed Nov 25 | TODO |
| 5.4 | In-AWS dead-man probe: Scheduler every 15 minutes, alarm with missing data as breaching | `core/infra/` | K(D) | T1 | 5.1 | Proven red once on a wrong path, then OK | Tue Dec 1 | TODO |
| 5.6 | Daily Stripe sandbox loop: Checkout, `pm_card_visa`, ledger row, reconciliation | `.github/workflows/stripe-loop.yml` | K(D) | T2 | 3.18 | Green run; proven red once | Tue Dec 1 | TODO |
| 5.7 | E2E Playwright against the deployed URL after every deploy (desktop Chromium, phone WebKit): judge door, creator, buyer, vote, recount; content checks, never status codes | `e2e/` | K(S) | T1 | 4.3 | Green on prod; a planted regression goes red; the served origin has no `mockServiceWorker.js` | from Wed Nov 25 | TODO |
| 5.8 | Post-merge main verdict per batch merge: per-SHA check-runs all success with a count floor (PR checks plus push checks); a push-event run exists for the SHA | n/a | S + C | T1 | 1.13 | Recorded in Notes per merge | throughout | TODO |
| 5.9 | Review lanes on risky paths (vote, verdict, ledger, auth, payments, infra): `poppy-reviewer`, then Codex, Greptile when credits exist; findings become Kiro tasks; at most 3 rounds; stop on a round with no medium-or-worse product bug | n/a | C + S + D | T1 | 1.7 | Each finding DONE (commit SHA) or ACCEPTED (reason) | each risky change | TODO |
| 5.14 | Secrets and MFA ledger (names only; VERIFIED, PENDING or UNSUPPORTED per control); gitleaks over full history; built bundles scanned for keys | `docs/SECURITY.md` (names only) | S + K(D); C checks | T1 | 5.1 | Ledger complete; scans exit 0 | ledger Tue Nov 24; scans Wed Dec 2 | TODO |
| 5.17 | Freeze-window change policy (claims, guards, tests, docs only in the last 48 h) | `PLAN.md` | S + D | T1 | n/a | Policy in the repo PLAN.md | Mon Nov 30 | TODO |
| 5.18 | `release-bundle` and `release-lock`: `kiroween-final` tag ruleset, manifest outside the commit, deploy by hash, deny policy tested | `.github/workflows/deploy-prod.yml`, `core/infra/` | K(D) | T1 | 5.2 | Dry run on dev: a changed artifact refuses; each denied action is denied | dry run Tue Dec 1; real Thu Dec 3 | TODO |
| 5.19 | `publish-guard` CI job keyed on `github.event.repository.private` (REPO-PUBLISH-CHECKLIST.md part A) | `scripts/publish-guard.mjs`, CI | K(D) | T1 | 1.13 | Proven red locally with the public flag set and a planted string; green while private | Tue Nov 24 | TODO |

### Phase 6: real people (every contact needs Stephen's yes first)

| # | Task | Files | Owner | T | Deps | Accept | Date | Status |
|---|---|---|---|---|---|---|---|---|
| 6.3 | Pre-registration and counting rules committed before the first counted ballot (tasks hash, envelope hash, seats, ballots per task, gate, deadline Wed Dec 2 12:00 PM ET, one 24 h extension, conditional seat rule) | `docs/PREREGISTRATION.md`, `docs/COUNTING-RULES.md` | S + D | T1 | human step, 3.3, 3.11 | Commit exists before the first counted ballot's timestamp | draft Wed Nov 25; commit Fri Nov 27 morning | TODO |
| 6.4 | Practice wave and an A/A round on the practice set: finish rate, tie rate, left-side rate | practice set | S sends; C reads | T1 | 4.3, human step | Rates recorded; pool resized | Thu Nov 26 | TODO |
| 6.5 | Judged design batch run, stored, inside the cap | `core/services/worker/` | K(D) code; S approves spend | T1 | 3.9, 3.11, human step, human step | Ledger total at most $50; outputs in S3 | Thu Nov 26 | TODO |
| 6.6 | Counted voting opens, design arena; wave 1 then top-up to the measured-rate number | n/a | S sends | T1 | 6.3, 6.5, human step | Seats filling; no running tally shown | Fri Nov 27 | TODO |
| 6.7 | Launch-post batch run and counted voting | n/a | K(D); S sends | T1 | 4.6, human step | Same checks as 6.5 and 6.6 | batch Sat Nov 28; voting Sun Nov 29 | TODO |
| 6.8 | Round closes Wed Dec 2 12:00 PM ET; gate computed once on a complete round; incomplete shows "not enough votes yet" | n/a | K(D) | T1 | 6.6 | Verdict and recount match from a clean seat | Wed Dec 2 | TODO |

### Phase 7: film, write-up and submit (repo artifacts only)

| # | Task | Owner | T | Deps | Accept | Date | Status |
|---|---|---|---|---|---|---|---|
| 7.1 | One fact sheet generated from the repo (generator written by Kiro); every number tagged; film, README, write-up and blog draw only from it | C + K(D) | T1 | 6.8 | No number on any surface missing from the sheet | Wed Dec 2 | TODO |

### Phase 8: freeze after Dec 4

| # | Task | Owner | Deps | Accept | Date | Status |
|---|---|---|---|---|---|---|
| 8.1 | Last repo PLAN.md commit before the deadline: every row DONE or CUT with a reason, plus a pointer to the fork | S | private step | No WIP or TODO left in the repo PLAN.md | before Fri Dec 4 2:00 PM PT | TODO |

---


## 9. Lanes and file ownership (every path in exactly one list)

| Path | Owner (drives Kiro) | Others may |
|---|---|---|
| `.kiro/steering/` foundation files | Stephen | Deem edits with a heads-up |
| `.kiro/steering/` back-end files, `.kiro/settings/mcp.json` | Deem | Stephen edits with a heads-up |
| `.kiro/specs/` per spec | the spec's owner in section 5 | reviewer comments only |
| `core/packages/contract/` | Deem | Stephen reviews every change (CONTRACT rule) |
| `core/packages/engine/`, `runner/`, `db/`, `core/services/`, `core/infra/` | Deem | Stephen fixes with a heads-up |
| `core/packages/api-client/` | generated (Stephen owns the generator config) | nobody edits by hand |
| `core/packages/ui/`, `core/packages/arena-web/`, `apps/` | Stephen | Deem fixes with a heads-up |
| `.github/workflows/`, `scripts/` | Deem | Stephen |
| `docs/kiro/`, `README.md` | Stephen | Deem |
| `docs/PREREGISTRATION.md`, `docs/COUNTING-RULES.md` | both, frozen at the first counted ballot | nobody after the freeze |
| `PLAN.md`, `*_TASKS.md` | the plan keeper of the day (Stephen on odd dates, Deem on even dates) | everyone for their own rows |

Backup owners: Stephen backs up Deem's Kiro rows and Deem backs up Stephen's. A 4 h stale lock is useless if nobody else can execute.

---


## 10. Shared contracts (filled by 2.8)

| Contract | Owner | Consumers | Definition (path) |
|---|---|---|---|
| API routes and schemas | Deem | both apps, judge door, power | `core/packages/contract/` and committed `openapi.json` |
| Problem types | Deem | all clients | `core/packages/contract/problems.ts` |
| Arena config | Deem + Stephen | both apps, `new-arena` skill, hook | `core/packages/contract/arena.ts` |
| Blind vote payload | Deem | vote UI | `core/packages/contract/vote.ts` |
| Export files and counting rules | Deem | Verify button, `verify` command, judges | `docs/COUNTING-RULES.md` and the export schema |
| UI test ids | Stephen | e2e | `core/packages/arena-web/testids.ts` |
| Facts | Kiro's generator (from the export); Claude audits | README, film, write-up | `docs/facts.generated.json` |

Contracts freeze first and change additively. A breaking change is announced to every consumer first, and its commit subject starts with `CONTRACT:`.

---


## 11. Coordination protocol

1. Before starting a row: `git pull`; set `WIP` with a clock timestamp in Notes; commit only PLAN.md; push to main. The pushed commit is the lock. If two people claim one row, the second push is rejected as non-fast-forward; that person pulls, sees `WIP`, and backs off.
2. After finishing: set `DONE` and write the evidence that met Accept in Notes (commit SHA, PR number, run id, measured number), at most about 300 characters. History lives in `git log -p PLAN.md`.
3. Blocked: `BLOCKED` plus one line of reason.
4. Never work a row someone else holds as `WIP` inside the TTL.
5. Hotfixes skip the claim; update PLAN.md right after, as its own commit.
6. Plan commits are separate commits: `status: <id> <CODE> <words>`, `plan: <words>`, `decision: <id> <words>`. Never bundled with code.
7. Code commits use Conventional Commits, one logical change each (`feat(engine): ...`, `test(engine): ...`, `docs(steering): ...`). Subject at most 100 characters.
8. Handoffs: `-> Name` in Notes. Cross-lane edits: "heads-up <name>: <files>" in Notes.
9. Deem can claim from the GitHub web editor (an edit of PLAN.md is a commit). NOT VERIFIED as his preferred path (Q3).

---


## 12. CI rules

1. Runner image pinned: `ubuntu-24.04`. Every gate runs bare (no pipe on its exit path).
2. Light checks on every branch push (lint, typecheck, unit and property tests). Heavy checks (deploy, e2e against the deployed URL, the Stripe loop) on the batch PR and on main.
3. After every batch merge: per-SHA check-runs for the merged SHA, count at least the PR run's jobs plus the push run's jobs, a push-event run exists for the SHA, then none non-success. Scheduled probe checks are filtered out of the verdict.
4. **While private, Actions minutes are metered.** GitHub Pro includes about 3,000 Linux minutes a month, resetting on the 1st; the account budgets are $0 with stop usage (SOURCED global rules, 2026-11-13). November usage so far: NOT VERIFIED (check: github.com/settings/billing). So: `paths-ignore` for `PLAN.md` and `*_TASKS.md` (Q4; a plan-only commit then carries no check-runs, and main is judged by the newest code commit); `concurrency` cancels superseded branch runs; heavy jobs on batch PRs only. A run blocked by billing is not a defect: run the same checks locally and record their exit codes. Never raise the budget without Stephen's yes.
5. After the flip (Thu Dec 3), minutes are free; keep the same jobs.
6. No Dependabot on the judged repo. No Kiro in CI unless Stephen approves a paid key.
7. Review rounds: at most 3 per change set; stop on a round with no medium-or-worse product bug.

---


## 14. Definition of done (checked Thu Dec 3, read back Fri Dec 4)

- [ ] Every row in the repo PLAN.md is DONE or CUT with a reason.
- [ ] The deployed URL serves both arenas, the judge door, the verdict list and the recount, logged out, on phone and laptop.
- [ ] The verdict recomputes from the public export on a clean machine with no key.
- [ ] `/.kiro` at the root with specs, steering, hooks, agents, workflows, skills; tracked and not ignored.
- [ ] Every commit on main is one logical change; no squash merges in history (`git log --merges` shows merge commits only from batch PRs).
- [ ] Repo public, license detected in About, publish-guard green on the first public run.
- [ ] Film under 3:00, public, narrated, real footage, measured.
- [ ] Every Devpost field and bonus box filled and read back after reload; `submitted_at` verified.
- [ ] No em dash, en dash or curly quote in any judged text.

---

