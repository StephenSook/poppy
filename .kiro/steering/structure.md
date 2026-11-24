---
inclusion: always
---

# Repo structure

## Layout
```
/.kiro/              specs, steering, hooks, agents, workflows, skills, settings
                     at the root, never ignored
/core/               the shared template (the skeleton)
  packages/contract    Zod schemas, OpenAPI generator, problem types
  packages/engine      blinding, vote rules, rating fit, intervals, listing gate
                       runs in browser and server
  packages/runner      model client, workflow runner, batch submit and collect,
                       budget ledger
  packages/db          schema, migrations, retry helper
  packages/api-client  generated client (never edited by hand)
  packages/ui          shared UI kit and design tokens
  packages/arena-web   shared arena screens: vote, reveal, verdict, store,
                       judge door
  services/api         the HTTP API
  services/worker      evaluation runs and queues
  infra                the CDK app and shared constructs
/apps/design-arena/  the website-design arena: arena.config.ts plus its thin web app
/apps/writing-arena/ the launch-post arena: arena.config.ts plus its thin web app
/powers/poppy/       poppy's own Kiro power
/docs/               Kiro usage table, hook log, acceptance proofs,
                     pre-registration, counting rules
```

## Rules
- core/ contains no word that names an app.
- An app adds only its arena config and a thin web app.
- An app that needs more must change core/ through a spec.
- The two apps are separate folders that import the one core.
- Sealed task text never goes in this repo. Only its hash commitments do.
