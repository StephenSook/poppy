/** Public surface of @poppy/runner. */
export { main, parseCli, defaultCliDeps, USAGE } from './cli.js';
export type { CliDeps, Command, ParsedCli } from './cli.js';

export * from './errors.js';
export { canonicalJson, sha256Hex } from './hash.js';

export { runBudget } from './commands/budget.js';
export { collectCommand } from './commands/collect.js';
export type { CollectDeps, CollectInput, CollectResult } from './commands/collect.js';
export { runPlan } from './commands/plan.js';
export type { PlanDeps, PlanInput, PlanReport } from './commands/plan.js';
export { formatRefResult, runRef } from './commands/ref.js';
export type { RefResult } from './commands/ref.js';
export { runCommand } from './commands/run.js';
export type { RunDeps, RunInput, RunResult } from './commands/run.js';
export { runLoop, DEFAULT_MAX_WAIT_MINUTES, POLL_INTERVAL_MS } from './commands/run-loop.js';
export type { LoopClock, RunLoopContext, RunLoopResult } from './commands/run-loop.js';

export { release, reserve, settle } from './budget/ledger.js';
export type { BudgetDb, BudgetReadTx, BudgetWriteTx, NewRunRow } from './budget/ledger.js';
export { buildBudgetReport, formatBudgetReport } from './budget/report.js';
export type { BudgetReport } from './budget/report.js';

export {
  asDrizzleLike,
  createBudgetDb,
  createDatabaseAdapters,
  createDbClientFromEnv,
  createEnvelopeDb,
  createRunPlanDb,
  findCapRowId,
} from './db/adapters.js';
export type { DatabaseAdapters, DrizzleLike } from './db/adapters.js';
export { resolveApiCredential, credentialSourceLabel } from './db/secrets.js';
export type { ApiCredential } from './db/secrets.js';

export { loadEnvelope } from './envelope/load.js';
export type { Envelope, EnvelopeDb } from './envelope/load.js';
export { loadManifest } from './manifest/load.js';
export type { Manifest } from './manifest/load.js';
export { computeHarnessRef } from './manifest/harness-ref.js';
export type { WorkflowDefinition } from './manifest/harness-ref.js';
export { resolveRunPlan } from './manifest/validate.js';
export type { RunPlanDb, ValidatedRunRequest } from './manifest/validate.js';

export { AnthropicModelClient, createAnthropicSdk } from './model-client/anthropic-client.js';
export { FakeModelClient } from './model-client/fake-client.js';
export type { ModelClient, RunOutcome, TokenUsage } from './model-client/types.js';

export { DirOutputStore } from './output-store/dir-store.js';
export { S3OutputStore } from './output-store/s3-store.js';
export { selectOutputStore } from './output-store/select.js';
export type { OutputStore } from './output-store/types.js';
