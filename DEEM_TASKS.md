# Deem's tasks (poppy, Kiroween 2026)

> **Status note (Dec 4).** This task list comes from the plan we wrote on Nov 22 and 23. We did not keep its status marks up to date, so the TODO marks do not show what was built. What shipped is in README.md ("What's real") and, commit by commit, in docs/kiro/AUTHORSHIP.md. Some planned rows were not built: payments, sign-in (auth, Turnstile, Clerk), the poppy power, .kiro/settings/mcp.json, AGENTS.md, the rematch spec and the stage-one check script.

Pulled from the team PLAN.md (2026-11-23, from 17:31 EST). If this file and PLAN.md disagree, PLAN.md wins.
Status lives in PLAN.md only. To claim a row: set it `WIP` with a clock time in Notes, commit PLAN.md alone, push to main. The GitHub web editor works for this (an edit is a commit). If two people claim the same row, the second push is refused: pull, see the claim, pick another row.

**Your lane:** the back end. `core/packages/contract`, `engine`, `runner`, `db`, `core/services/api`, `core/services/worker`, `core/infra`, CI workflows and scripts.
**Kiro writes all of the code** (Kiro's own agent only; work through another tool does not count for this hackathon). You drive Kiro, read every diff, and approve each commit.
**Every commit is one logical change.** Stage named paths only. Never squash, rebase or force-push. Batch PRs merge with a merge commit.
**Dates:** each step below is due at least 48 hours before the step it blocks. `LATE` means that window is already gone; please do it today.

---

## 2. Until your Kiro credits arrive

Codes took 6 to 12 days for some people. Until yours lands:
- Stephen drives your specs on his Kiro account and you review every diff and approve the design (recommended). Do not share one login between two people; whether Kiro's terms allow it is not checked.
- Or use your own Kiro account's free allowance (the amount is not checked).
- Keep the human work below moving: sealed tasks, the database spike, AWS, reviews.
- When the code arrives, redeem it while signed in to your one Kiro sign-in method, never the AWS Identity Center sign-in. Look for "Kiroupon successfully redeemed!" and a "kiroween" line on your usage page. Redeem by Fri Dec 4.

## 4. Kiro rows you drive (Kiro writes it; you review and approve each commit)

| # | Task | Date | Accept |
|---|---|---|---|
| 3.1 | `arena-core` (Stephen starts it tonight; you review and take it over) | Tue Nov 24 | properties green at numRuns 100+ |
| 2.1, 2.2 | `api-contract` spec (Design-First) and the contract package | Tue Nov 24 | regenerate, then `git diff --exit-code` clean |
| 2.5 | `data-model` spec (Design-First) | Tue Nov 24 to Wed Nov 25 | approved before any migration |
| 1.3 | Back-end steering files: `vote-integrity`, `api-contract`, `database`, `payments`, `infra`, `auth`, `testing`, `core-boundary` | as each layer starts | each before its spec |
| 1.4 | `.kiro/settings/mcp.json` (you write it by hand; Kiro is denied writes there): Chrome DevTools, AWS IaC, Aurora DSQL, Stripe sandbox, docs; `${VAR}` only | Tue Nov 24 | tools listed in the IDE |
| 1.13, 5.19 | CI skeleton and the `publish-guard` job (passes while the repo is private, fails if it goes public still holding a private-only fact) | Tue Nov 24 | first PR green; guard proven red locally |
| 3.4 | Database spike (about 2 h): DSQL cluster, 3-table migration, a Lambda without VPC inserts a vote and debits a ledger with `FOR UPDATE` and retry, two concurrent debits show one 40001 and the retry wins. Exit rule: if any step fails and the fix is not obvious, switch to Neon with the same schema | Tue Nov 24 if your AWS user exists, else Wed Nov 25 | each step logged |
| 3.2, 3.3 | `rating-engine` (Bradley-Terry, task-clustered bootstrap, gate) and `gate-calibration` (10% pilot-wide target) | Tue Nov 24 to Wed Nov 25 | properties green; simulated pilot-wide false listing at most 10% |
| 3.5, 3.14 | Migrations with `dsql-lint`; health routes | Wed Nov 25 | applied in dev; content check |
| 3.6 | `identity-and-vote-integrity`: study ids, single-use invites, seats, re-issue, deadline and one extension | Wed Nov 25 | the 4-seat test round passes |
| 5.1, 5.2 | `platform-infra` (CDK) and GitHub OIDC deploy | Wed Nov 25 | deployed by CI; every origin refuses a request without the CloudFront header |
| 4.3 | Thin vote slice on the deployed dev URL (with Stephen) | Wed night; latest Thu noon | Stephen walks it, logged out |
| 3.7 | `model-runner`: one ModelClient, workflow manifest, envelope, tool sandbox, batches, `maxRetries: 0` | Wed Nov 25 to Thu Nov 26 | envelope and sandbox checks pass |
| 3.8, 3.9, 3.10 | `budget-ledger` with the preflight (one lifetime $50 cap); the three batch drills; `run-pipeline` | Thu Nov 26 | drills pass; preflight refuses above $50 |
| 3.11, 6.5 | Sealed-task hash test; the judged design run inside the cap (Stephen approves the spend) | Thu Nov 26 | ledger at most $50; outputs in S3 |
| 3.13, 3.16 | Public verdicts, export and `verify`; retry dry run | Fri Nov 27 | the recount fixture matches from a clean clone |
| 3.12, 6.7 | `workflow-manifest`; launch-post run | Sat Nov 28 | edit after a pass clears the listing |
| 1.5, 1.6, 1.7 | Powers (DSQL, IaC, Stripe), hooks (each tripped once), custom agents | Tue Nov 24 to Sat Nov 28 | seen to run in a recorded session |
| 1.15 | Kiro CLI for real: `/spec run`, requirements analysis, `/config` | Sat Nov 28 | session excerpts saved |
| 3.17, 3.18 | Auth back end; `credits-ledger` and Checkout | Sun Nov 29 to Mon Nov 30 | webhook property; `stripe trigger` reconciles |
| 3.19 | `spend-breaker` | Mon Nov 30 | the flag, the mapping and concurrency 0 each work on dev |
| 3.20, 5.4, 5.6 | Creator payouts in the sandbox; dead-man probe; daily Stripe loop | Tue Dec 1 | sandbox transfer; probes proven red once |
| 5.18 | Release bundle and lock (`kiroween-final` tag, manifest, deny policy) | dry run Tue Dec 1; real Thu Dec 3 | a changed artifact refuses |
| 1.14 | Stage-one check from a clean clone | Thu Dec 3 | green |

## 5. Checkpoints

- **CHECKPOINT Wed Nov 25 noon:** both app shells compile against the generated client.
- **GO/NO-GO Fri Nov 27 noon:** stored real design outputs; the deployed URL serves a blind pair, a vote, the reveal and a recount; the pre-registration is committed.
- **GO/NO-GO 2 Mon Nov 30:** the full loop on the deployed URL.
- **Round deadline Wed Dec 2 12:00 PM ET.**

## 6. Rules for your lane

1. Contracts freeze first and change only additively. A breaking change is announced to Stephen first, and its commit subject starts with `CONTRACT:`.
2. No mock or hard-coded data on any judged path. Real votes from real people only. Seeding creates zero votes.
3. One lifetime $50 cap on model spend. Batch first, one request per run. Live calls are a dry run by default.
4. Stripe test mode only. A live key never appears anywhere.
5. Secrets only in SSM and your OS credential store. Never in a file, a chat, a commit or `mcp.json` (use `${VAR}`).
6. Every commit message, branch name and PR body becomes public on Thu Dec 3. Keep them neutral: no personal data, no private paths.
7. A feature is named in the docs only after it ran on the deployed URL.
8. While the repo is private, CI minutes are limited. Heavy jobs run on batch PRs only. A run blocked by billing is not a bug: run the checks locally and note the exit codes. Never raise a budget.
9. Never weaken a test to make it pass.
