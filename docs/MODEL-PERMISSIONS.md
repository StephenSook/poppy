# Model permissions

This file records, for each model provider that could make a judged output, what the event rules and organizers have said, and the founders' provisional decision.

## Status by provider

| Provider | Live calls allowed | Offline generation of stored outputs allowed | Source |
|---|---|---|---|
| The Anthropic API | unanswered | unanswered | Organizer question, see below |
| Anthropic models on Amazon Bedrock | unanswered | unanswered | Organizer question, see below |
| A Kiro-hosted route | unanswered | unanswered | Organizer question, see below |

Source of every cell: the organizer question "Calling a model API at runtime inside the app" on the Kiroween 2026 Devpost forum (topic 45958). It was posted 2026-11-22. It had no reply as of 2026-11-24.

## Rule text that applies

> If a Project integrates any third-party SDK, APIs and/or data, Entrant must be authorized to use them in accordance with any terms and conditions or licensing requirements of the tool.

This is a condition, not a permission. We must hold authorization under each vendor's terms. The rule does not say that any provider is allowed.

## Contrary signal

A community moderator wrote "Only Kiro" about third-party models. This is not an organizer ruling.

## Provisional decision

Recorded 2026-11-24 by the founders: go ahead with the Anthropic API, at stated risk.

- Amazon Bedrock answers only an "AWS-hosted only" ruling. It does not answer an "only Kiro" ruling.
- An organizer answer before 2026-11-25 18:00 ET overrides this decision. The file is updated the same day with the answer and its link.

## What the app does with a model

The app uses a model to generate the outputs that voters compare. Kiro's own agent writes all product code. The model is part of what the product does, not how it is built.
