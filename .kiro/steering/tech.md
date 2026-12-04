---
inclusion: always
---

# Tech stack

The stack is decided. Do not change it without asking.

## Language and repo
- TypeScript strict everywhere.
- pnpm workspaces and Turborepo.

## Front end
- Vite, React 19, TanStack Router and TanStack Query.
- Tailwind CSS v4, shadcn/ui, lucide icons.
- Single-page apps. Sign-in is a route in the app.

## Back end
- Node.js 24.
- Hono with @hono/zod-openapi.
- Runs on AWS Lambda through @hono/aws-lambda.

## Contract
- Zod schemas in one shared package are the source of truth.
- The server emits OpenAPI 3.1.
- Clients are generated with Orval with no mocks. Test fixtures parse with the contract's Zod schemas.
- Errors are RFC 9457 problem+json.
- The /v1 API only changes additively.

## Data
- Amazon Aurora DSQL with Drizzle (the DSQL adapter).
- S3 for large outputs.
- DSQL rules:
  - One DDL statement per transaction.
  - CREATE INDEX ASYNC.
  - At most 3,000 rows per write transaction.
  - No triggers.
  - Retry on serialization errors.

## Identity
- Amazon Cognito, for identity only.
- Roles, seats and sessions live in our database.

## Model
- The Anthropic API, model claude-sonnet-5-5, behind one ModelClient interface.
- Precomputed runs use the Message Batches API.
- Batch create calls use maxRetries: 0.

## Payments
- Stripe sandbox only.
- Checkout for credit packs.
- Our own append-only ledger.
- Connect for creator payouts.

## Infrastructure
- One AWS CDK app in TypeScript.
- CloudFront and S3 for the apps.
- An API Gateway HTTP API in front of Lambda.
- Secrets in SSM Parameter Store.

## CI
- GitHub Actions on ubuntu-24.04.
- Every gate runs with no pipe on its exit path.

## Tests
- Vitest.
- fast-check property tests with numRuns of at least 100.
- Tag each property test "Feature: <spec>, Property <N>".
- Playwright with axe for the UI.
