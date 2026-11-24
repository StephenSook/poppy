---
inclusion: always
---

# Evidence and honesty rules

These rules bind every change.

## Data
- Never invent a vote, a user, a quote, a run, a number or a result.
- Real votes come only from real people.
- No mock or hard-coded data on any judged or user-facing path.
- Every number on a screen comes from the database, the public export or a generated fact file.
- Seeded data is labelled where a user sees it.
- Seeding creates zero votes.
- Never edit stored model outputs, votes or sealed tasks.
- Sealed tasks never enter this repo.

## Docs and claims
- Name a feature in docs only after it ran.
- Write what ran, not what is planned.
- Label planned work PLANNED.
- Every judge-facing claim must be checkable from the repo or the deployed app.

## Tests
- Never weaken a test or a property to make it pass.
- Fix the code, or stop and flag the requirement.

## Secrets
- No secrets in any file.
- Env files stay local.
- Keys come from the parameter store.
- Only placeholder names go in .env.example.

## Money
- Model spend has one lifetime cap of 50 US dollars across all environments.
- Live model calls default to a dry run.
- Stripe test mode only.
- A live key is never written anywhere.
