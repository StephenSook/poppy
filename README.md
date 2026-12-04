# poppy

Blind taste tests for AI workflows.

Real people see two outputs for the same task. One came from an AI workflow. The other came from the plain model with no workflow. Voters don't know which side is which. A workflow is called better only when its verdict interval says it beats the plain model.

## Try it

| Arena | Link | Each side shows |
|---|---|---|
| Website design | https://poppy-design-arena.vercel.app | one landing page, in a sandboxed frame |
| Launch posts | https://poppy-writing-arena.vercel.app | one launch post of at most 60 words |

- **Judges:** your codes are in the private testing instructions on Devpost. A judge code (on the app, Judge code) opens practice pairs: you vote, then both sides are labeled Workflow and Plain model. Judge votes are practice votes and never change a verdict.
- **Voters:** an invitation link opens the first blind pair. Press 1 for left, 2 for right, T for a tie. Four picks fill a seat.
- **Verify:** on a published verdict, press Verify. Your browser recomputes the verdict from the published data and shows "same bytes" or the first difference.

## What's real

Numbers as of 2026-12-04 15:55 ET. Every number on the site comes from the API, never from the page.

- 74 stored model outputs from `claude-sonnet-5-5`: 26 for the two counted rounds (12 landing pages, 14 launch posts) and 48 for the judges' practice pairs (8 practice tasks per arena, each run by both workflows and the plain model). 72 ran through the Anthropic Message Batches API and 2 were direct smoke-test calls. Each output is stored once in S3 and checked against its SHA-256 hash every time it's served.
- Model spend: $0.80 of a hard $50 cap. The runner reserves the worst case before every call and refuses anything that would pass the cap.
- 20 counted votes so far: 3 of 4 seats are filled in the website round and 2 of 4 in the launch-post round (Stephen's own seat is one in each). A verdict shows only when a round fills up; until then the site says so. Counted rounds stay open until 2026-12-11 22:00 UTC.
- Seeded rounds are labeled "seeded" on the site. Seeding creates rounds and codes. It never creates a vote.

## How it works

```mermaid
flowchart LR
  subgraph Browser
    D[design arena app] --- W[launch post arena app]
  end
  D -- /v1 --> V[Vercel rewrite]
  W -- /v1 --> V
  V --> L[API: Hono on AWS Lambda]
  L --> P[(PostgreSQL on Neon)]
  L --> S[(S3: stored outputs)]
  R[runner CLI] -- Message Batches --> A[Anthropic API]
  R --> S
  R --> P
  E[rating engine] -. same code .- L
  E -. same code .- D
```

1. The **runner** (`core/packages/runner`) runs each workflow and the plain model on every task under the arena's fixed settings. It stores each final output in S3 and writes the run, its cost and the ledger row in one transaction.
2. The **engine** (`core/packages/engine`) builds each voter's schedule, assigns sides, blinds every pair and computes the verdict. The same code runs on the server and in the browser.
3. The **API** (`core/services/api`) serves blind pairs, records ballots with idempotency keys and never returns a workflow id, a side label or a model name to a voter.
4. The **apps** show the pair, take the vote and show the verdict with its interval.

## One skeleton, two apps

`core/` is the skeleton: the contract, the engine, the database, the API, the runner, the UI kit and the shared voter screens. It never names an app.

`apps/design-arena` and `apps/writing-arena` are two thin apps that mount the same screens. Apart from their package names and a lint rule that stops each app importing the other, only `arena.config.ts` differs: the design arena shows HTML in a sandboxed frame, the launch-post arena shows text.

## Built with Kiro

- **Specs** (`.kiro/specs/`, 10): data-model, api-contract, arena-core, rating-engine, web-foundation, vote-ui, ui-polish, model-runner, practice, judge-door. Each has requirements in EARS form, a design and commit-sized tasks.
- **Steering** (`.kiro/steering/`, 8 files): product, evidence, design, tech, structure, API contract, database and git rules.
- **Hooks** (`.kiro/hooks/`): `dsql-lint` is a PostFileSave hook that checks a migration against the Aurora DSQL rules. Claude Code wrote it after the Kiro IDE sessions and we never saw it fire inside Kiro; the same script runs in CI on every push.
- **Kiro CLI over ACP:** we drove Kiro's own agent headless through the Agent Client Protocol. Of the 493 commits on main up to d96fee6 (merges not counted), the Kiro CLI wrote 381 and the Kiro IDE 24; Claude Code wrote 87: the API's route layer, the migration runner, the seed and verdict commands, deploy, CI, guards and docs. By lines added (lockfile and generated files left out): Kiro 82,357, Claude Code 5,528.
- **Property-based tests:** 262 fast-check property checks (`fc.assert` calls) across 86 test files; 83 of those files tag each property with its spec and property number.
- **Custom agent with MCP:** `.kiro/agents/claims-auditor.json` is a custom agent whose only MCP server is the read-only fetch server, and it may write only one file. On Dec 4 Kiro ran it to check this README's live numbers against the public API; it wrote `docs/kiro/claims-audit.md` (7 claims match, 0 mismatch, 4 not exposed by the API).
- **Authorship ledger:** `docs/kiro/AUTHORSHIP.md` lists who wrote every commit: Kiro IDE, Kiro CLI, a human, or another agent.

## Run it locally

```sh
pnpm install
pnpm typecheck && pnpm lint && pnpm test
DATABASE_URL=postgres://... pnpm --filter @poppy/db migrate
DATABASE_URL=postgres://... pnpm --filter @poppy/api dev   # API on http://localhost:8787
pnpm --filter @poppy/app-design dev                         # app; /v1 goes to API_PROXY_TARGET
```

The apps call the API on their own origin. In production a Vercel rewrite forwards `/v1` to the API (`core/infra/scripts/deploy-sites.mjs`); in development the Vite dev server forwards `/v1` to `API_PROXY_TARGET` (default `http://localhost:8787`).

## Honest limits

- The new AWS account is on hold: AWS won't create Aurora DSQL clusters or CloudFront distributions until it verifies the account. The database runs on Neon PostgreSQL and the sites on Vercel. The stack in `core/infra` still holds the DSQL and CloudFront design behind `-c database=dsql` and `-c sites=cloudfront`.
- The same hold capped the API at 5 concurrent Lambda runs. It is 40 now, and a request for more is open.
- No counted verdict exists until real voters fill a round.

## License

Apache-2.0. Fonts: Schibsted Grotesk and JetBrains Mono under the SIL Open Font License.
