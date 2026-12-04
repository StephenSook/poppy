import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runBudget } from './commands/budget.js';
import { collectCommand } from './commands/collect.js';
import { formatRefResult, runRef } from './commands/ref.js';
import { runCommand } from './commands/run.js';
import { DEFAULT_MAX_WAIT_MINUTES, type LoopClock } from './commands/run-loop.js';
import {
  asDrizzleLike,
  createDatabaseAdapters,
  createDbClientFromEnv,
  type DatabaseAdapters,
} from './db/adapters.js';
import {
  resolveApiCredential,
  credentialSourceLabel,
  type ApiCredential,
} from './db/secrets.js';
import type { TransactionOptions } from './db/transactions.js';
import { CliUsageError, RunnerError } from './errors.js';
import { assertSafeLogText } from './logging.js';
import { loadManifest, type Manifest, type WorkflowSource } from './manifest/load.js';
import { AnthropicModelClient, createAnthropicSdk } from './model-client/anthropic-client.js';
import type { ModelClient } from './model-client/types.js';
import { selectOutputStore } from './output-store/select.js';
import type { OutputStore } from './output-store/types.js';

export type Command = 'plan' | 'run' | 'collect' | 'budget' | 'ref';

export interface ParsedCli {
  readonly command: Command;
  /** `--workflows`: one directory, or one or more definition files. */
  readonly workflows?: readonly string[];
  readonly taskDir?: string;
  readonly envelopeHash?: string;
  readonly statePath?: string;
  readonly live: boolean;
  readonly direct: boolean;
  readonly maxWaitMinutes: number;
  /** `ref <definition.json>`. */
  readonly definitionPath?: string;
  /** `ref --task <file>`. */
  readonly taskPath?: string;
}

export const USAGE = [
  'usage: poppy-runner <command> [options]',
  '  plan    --workflows <dir|files...> --task-dir <dir> --envelope-hash <hash> [--direct]',
  '  run     --workflows <dir|files...> --task-dir <dir> --envelope-hash <hash> [--direct]',
  '          [--live --state <file> [--max-wait-minutes <n>]]   (without --live: dry run)',
  '  collect --state <file> [--workflows <dir|files...> --task-dir <dir>] [--envelope-hash <hash>]',
  '          [--direct] [--max-wait-minutes <n>]',
  '  budget',
  '  ref     <definition.json> [--task <file>]',
].join('\n');

const COMMANDS: readonly Command[] = ['plan', 'run', 'collect', 'budget', 'ref'];

const MANIFEST_OPTIONS = ['workflows', 'task-dir', 'envelope-hash', 'direct'] as const;

/** The options each command accepts. Any other option is a usage error. */
const ALLOWED: Readonly<Record<Command, readonly string[]>> = {
  plan: MANIFEST_OPTIONS,
  run: [...MANIFEST_OPTIONS, 'live', 'state', 'max-wait-minutes'],
  collect: [...MANIFEST_OPTIONS, 'state', 'max-wait-minutes'],
  budget: [],
  ref: ['task'],
};

const OPTION_DEFS = {
  workflows: { type: 'string', multiple: true },
  'task-dir': { type: 'string' },
  'envelope-hash': { type: 'string' },
  state: { type: 'string' },
  live: { type: 'boolean' },
  direct: { type: 'boolean' },
  'max-wait-minutes': { type: 'string' },
  task: { type: 'string' },
} as const;

function isCommand(value: string | undefined): value is Command {
  return value !== undefined && (COMMANDS as readonly string[]).includes(value);
}

function parseMaxWait(value: string | undefined): number {
  if (value === undefined) return DEFAULT_MAX_WAIT_MINUTES;
  const minutes = Number(value);
  if (value.trim() === '' || !Number.isFinite(minutes) || minutes <= 0) {
    throw new CliUsageError('--max-wait-minutes must be a positive number.');
  }
  return minutes;
}

/**
 * Parses argv (without the node and script entries) with node:util parseArgs. Throws
 * CliUsageError on an unknown command, an unknown option, an option used with the wrong command,
 * a missing required option, or `run --live` without `--state`. The error text never echoes a value.
 */
export function parseCli(argv: readonly string[]): ParsedCli {
  const [command, ...rest] = argv;
  if (!isCommand(command)) throw new CliUsageError('Unknown or missing command.');

  let parsed: ReturnType<typeof parseArgs<{ options: typeof OPTION_DEFS; allowPositionals: true }>>;
  try {
    parsed = parseArgs({ args: [...rest], options: OPTION_DEFS, allowPositionals: true, strict: true });
  } catch {
    throw new CliUsageError('Unknown option or a missing option value.');
  }
  const { values, positionals } = parsed;

  for (const name of Object.keys(values)) {
    if (!ALLOWED[command].includes(name)) {
      throw new CliUsageError(`The option --${name} is not valid for ${command}.`);
    }
  }
  const expectedPositionals = command === 'ref' ? 1 : 0;
  if (positionals.length !== expectedPositionals) {
    throw new CliUsageError(`${command} takes ${expectedPositionals} positional argument(s).`);
  }

  const live = values.live === true;
  const direct = values.direct === true;
  const workflows = values.workflows;
  const taskDir = values['task-dir'];
  const envelopeHash = values['envelope-hash'];
  const statePath = values.state;

  if (command === 'plan' || command === 'run') {
    if (workflows === undefined || taskDir === undefined || envelopeHash === undefined) {
      throw new CliUsageError(`${command} needs --workflows, --task-dir and --envelope-hash.`);
    }
  }
  if (command === 'run' && live && statePath === undefined) {
    throw new CliUsageError('run --live requires --state <file>.');
  }
  if (command === 'collect') {
    if (statePath === undefined) throw new CliUsageError('collect requires --state <file>.');
    if ((workflows === undefined) !== (taskDir === undefined)) {
      throw new CliUsageError('collect needs --workflows and --task-dir together, or neither.');
    }
  }

  return {
    command,
    live,
    direct,
    maxWaitMinutes: parseMaxWait(values['max-wait-minutes']),
    ...(workflows === undefined ? {} : { workflows }),
    ...(taskDir === undefined ? {} : { taskDir }),
    ...(envelopeHash === undefined ? {} : { envelopeHash }),
    ...(statePath === undefined ? {} : { statePath }),
    ...(command === 'ref' ? { definitionPath: positionals[0] as string } : {}),
    ...(values.task === undefined ? {} : { taskPath: values.task }),
  };
}

// ---------------------------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------------------------

/** Everything `main` touches outside the process. Tests replace these. */
export interface CliDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly repoRoot: string;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  /** Opens the database connection. Called only by commands that need the database. */
  readonly createAdapters: (env: Readonly<Record<string, string | undefined>>) => DatabaseAdapters;
  readonly resolveCredential: () => Promise<ApiCredential>;
  readonly createModelClient: (credential: ApiCredential) => ModelClient;
  readonly createOutputStore: (env: Readonly<Record<string, string | undefined>>, repoRoot: string) => OutputStore;
  readonly clock: LoopClock;
  readonly tx: TransactionOptions;
  readonly loadManifest: (workflows: WorkflowSource, taskDir: string, repoRoot: string) => Promise<Manifest>;
}

function defaultRepoRoot(): string {
  // src/cli.ts -> runner -> packages -> core -> repository root
  return fileURLToPath(new URL('../../../../', import.meta.url));
}

const realClock: LoopClock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
};

export function defaultCliDeps(): CliDeps {
  return {
    env: process.env,
    repoRoot: defaultRepoRoot(),
    out: (line) => {
      process.stdout.write(`${line}\n`);
    },
    err: (line) => {
      process.stderr.write(`${line}\n`);
    },
    createAdapters: (env) => createDatabaseAdapters(asDrizzleLike(createDbClientFromEnv(env))),
    resolveCredential: () => resolveApiCredential(),
    createModelClient: (credential) => new AnthropicModelClient(createAnthropicSdk(credential)),
    createOutputStore: (env, repoRoot) => selectOutputStore({ env, repoRoot }),
    clock: realClock,
    tx: {},
    loadManifest,
  };
}

/** Message lines that may be printed: each line passes the log guard, else only the error name. */
function safeMessageLines(err: RunnerError): readonly string[] {
  const lines = err.message.split('\n');
  try {
    for (const line of lines) assertSafeLogText(line);
    return lines;
  } catch {
    return [err.name];
  }
}

async function resolveWorkflowSource(paths: readonly string[]): Promise<WorkflowSource> {
  if (paths.length === 1) {
    const only = paths[0] as string;
    try {
      if ((await stat(only)).isDirectory()) return only;
    } catch {
      // A path that cannot be read is reported by loadManifest.
    }
  }
  return paths;
}

async function dispatch(cli: ParsedCli, deps: CliDeps): Promise<void> {
  const print = (line: string): void => {
    assertSafeLogText(line);
    deps.out(line);
  };

  if (cli.command === 'ref') {
    const result = await runRef(cli.definitionPath as string, cli.taskPath, deps.repoRoot);
    deps.out(formatRefResult(result));
    return;
  }

  const adapters = deps.createAdapters(deps.env);

  if (cli.command === 'budget') {
    const capRowId = await adapters.findCapRowId();
    const { lines } = await runBudget(adapters.budgetDb, capRowId);
    for (const line of lines) print(line);
    return;
  }

  // One credential read, shared by the client and by the pre-flight check. A command that makes
  // no model call never reads a key.
  let credential: Promise<ApiCredential> | undefined;
  const resolveCredential = (): Promise<ApiCredential> => {
    credential ??= deps.resolveCredential();
    return credential;
  };
  const client: ModelClient = {
    createStepBatch: async (req) => deps.createModelClient(await resolveCredential()).createStepBatch(req),
    pollBatch: async (id) => deps.createModelClient(await resolveCredential()).pollBatch(id),
    sendDirect: async (req) => deps.createModelClient(await resolveCredential()).sendDirect(req),
    countTokens: async (req) => deps.createModelClient(await resolveCredential()).countTokens(req),
  };
  const credentialLabel = async (): Promise<ApiCredential> => {
    const resolved = await resolveCredential();
    print(credentialSourceLabel(resolved));
    return resolved;
  };

  const needsStore = (cli.command === 'run' && cli.live) || cli.command === 'collect';
  const outputStore: OutputStore = needsStore
    ? deps.createOutputStore(deps.env, deps.repoRoot)
    : {
        write: () => Promise.reject(new CliUsageError('A dry run writes no output.')),
        read: () => Promise.reject(new CliUsageError('A dry run reads no output.')),
      };

  const manifest =
    cli.workflows !== undefined && cli.taskDir !== undefined
      ? await deps.loadManifest(await resolveWorkflowSource(cli.workflows), cli.taskDir, deps.repoRoot)
      : undefined;

  const capRowId = await adapters.findCapRowId();
  const shared = {
    client,
    planDb: adapters.planDb,
    envelopeDb: adapters.envelopeDb,
    budgetDb: adapters.budgetDb,
    outputStore,
    clock: deps.clock,
    tx: deps.tx,
    print,
    resolveCredential: credentialLabel,
  };

  if (cli.command === 'collect') {
    const result = await collectCommand(shared, {
      statePath: cli.statePath as string,
      repoRoot: deps.repoRoot,
      direct: cli.direct,
      maxWaitMinutes: cli.maxWaitMinutes,
      ...(manifest === undefined ? {} : { manifest }),
      ...(cli.envelopeHash === undefined ? {} : { envelopeHash: cli.envelopeHash }),
    });
    print(
      `recorded: ${result.result.recorded.length}, released: ${result.result.released.length}, ` +
        `already settled: ${result.result.alreadySettled.length}`,
    );
    return;
  }

  // plan, and run with or without --live.
  const live = cli.command === 'run' && cli.live;
  const result = await runCommand(shared, {
    manifest: manifest as Manifest,
    envelopeHash: cli.envelopeHash as string,
    capRowId,
    live,
    direct: cli.direct,
    maxWaitMinutes: cli.maxWaitMinutes,
    repoRoot: deps.repoRoot,
    ...(cli.statePath === undefined ? {} : { statePath: cli.statePath }),
  });
  if (result.mode === 'live') {
    print(
      `recorded: ${result.result.recorded.length}, released: ${result.result.released.length}, ` +
        `already settled: ${result.result.alreadySettled.length}`,
    );
  } else if (cli.command === 'run') {
    print('dry run: no model call was made. Add --live --state <file> to run.');
  }
}

/** First arguments that print the usage to stdout and exit 0. */
const HELP_ARGS: readonly string[] = ['--help', '-h', 'help'];

/**
 * Drops one leading `--`. pnpm 12 forwards the separator in `pnpm runner -- <args>` to the
 * script, so without this the command would be read as `--`.
 */
export function stripLeadingSeparator(argv: readonly string[]): readonly string[] {
  return argv[0] === '--' ? argv.slice(1) : argv;
}

/**
 * The single catch boundary. Returns the exit status: 0 when the command completed, the
 * RunnerError's own code otherwise (75 for a batch still in progress, 2 for a usage error), and 1
 * for any other failure. Prints one-line, secret-free messages. Never calls process.exit.
 */
export async function main(argv: readonly string[], overrides: Partial<CliDeps> = {}): Promise<number> {
  const deps: CliDeps = { ...defaultCliDeps(), ...overrides };
  const args = stripLeadingSeparator(argv);
  if (args.length >= 1 && HELP_ARGS.includes(args[0] as string)) {
    deps.out(USAGE);
    return 0;
  }
  try {
    await dispatch(parseCli(args), deps);
    return 0;
  } catch (error) {
    if (error instanceof RunnerError) {
      for (const line of safeMessageLines(error)) deps.err(`error: ${line}`);
      if (error instanceof CliUsageError) deps.err(USAGE);
      return error.exitCode;
    }
    // Any other error may carry a query, a path or a connection string, so only its name is shown.
    deps.err(`error: unexpected failure (${error instanceof Error ? error.name : 'unknown'}).`);
    return 1;
  }
}
