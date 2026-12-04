# Claims audit

Fetched: UTC time not recorded. The claims-auditor agent has no clock tool and no shell, so it could not read the time. The README says its numbers are "as of 2026-12-04 05:00 ET".

Produced by the claims-auditor custom agent (.kiro/agents/claims-auditor.json) with the fetch MCP server.

Endpoints fetched (raw JSON):

- https://poppy-design-arena.vercel.app/v1/status
- https://poppy-design-arena.vercel.app/v1/rounds/ab13239b-a611-45f1-935e-02d47bd642ff
- https://poppy-writing-arena.vercel.app/v1/rounds/0dd3f6b0-ae61-400b-abb4-a840a22fddb2
- https://poppy-design-arena.vercel.app/v1/verdicts

| Claim | What README.md says | Live value | Endpoint and field | Match |
|---|---|---|---|---|
| Stored model outputs | "74 stored model outputs from `claude-sonnet-5-5`" | 74 | /v1/status, runsCompleted.count | Yes |
| Model spend | "Model spend: $0.80 of a hard $50 cap." | 0.803491 | /v1/status, modelBudget.usedUsd | Yes, README gives it to the cent |
| Model spend cap | "$0.80 of a hard $50 cap" | 50 | /v1/status, modelBudget.capUsd | Yes |
| Verdicts | "No counted verdict exists until real voters fill a round." | items: [] | /v1/verdicts, items | Yes |
| Ballots to fill a seat (design round) | "Four picks fill a seat." | 4 | /v1/rounds/ab13239b-a611-45f1-935e-02d47bd642ff, plan.ballotsPerSeat | Yes |
| Ballots to fill a seat (writing round) | "Four picks fill a seat." | 4 | /v1/rounds/0dd3f6b0-ae61-400b-abb4-a840a22fddb2, plan.ballotsPerSeat | Yes |
| Seeded rounds are labeled | "Seeded rounds are labeled \"seeded\" on the site." | seeded: true on both rounds | both round endpoints, seeded | Yes |
| Counted votes | "0 counted votes so far." | not returned by any fetched endpoint | none | Not checkable |
| Outputs for counted rounds | "26 for the two counted rounds (12 landing pages, 14 launch posts)" | not returned by any fetched endpoint | none | Not checkable |
| Outputs for practice pairs | "48 for the judges' practice pairs" | not returned by any fetched endpoint | none | Not checkable |
| Batch and smoke-test split | "72 ran through the Anthropic Message Batches API and 2 were direct smoke-test calls" | not returned by any fetched endpoint | none | Not checkable |

## Mismatches

None.

## Notes

- 7 rows match. 0 rows mismatch. 4 rows could not be checked because the public endpoints do not expose those numbers.
- README.md states no seat count per round and no round deadline, so there is nothing to compare for those. The live rounds report plan.seats 4 and deadlineAt 2026-12-11T22:00:00.000Z for both.
- Both live rounds have the same plan: tasksPerWorkflow 4 and workflowsPerArena 2. The README says the counted rounds hold 12 landing pages and 14 launch posts. The plan does not show the output count, so this is not a verdict, but the founder may want to confirm the 14.
- Both rounds report state "open".
- /v1/status returns lastBatchAt.at null with the evidence text "PLANNED: no batch table yet (runner spec)". The README makes no claim about it.
