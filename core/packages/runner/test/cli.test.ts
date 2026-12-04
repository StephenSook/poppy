import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main, parseCli, USAGE, type CliDeps } from '../src/cli.js';
import type { DatabaseAdapters } from '../src/db/adapters.js';
import type { EnvelopeDb } from '../src/envelope/load.js';
import {
  BatchStillInProgressError,
  CliUsageError,
  EXIT_STILL_IN_PROGRESS,
  RUNNER_ERROR_CLASSES,
} from '../src/errors.js';
import { sha256Hex } from '../src/hash.js';
import { computeHarnessRef, type WorkflowDefinition } from '../src/manifest/harness-ref.js';
import type { Manifest } from '../src/manifest/load.js';
import type { RunPlanDb } from '../src/manifest/validate.js';
import { FakeModelClient } from '../src/model-client/fake-client.js';
import { InMemoryBudgetDb } from './helpers/in-memory-budget-db.js';

const CAP_ID = '00000000-0000-4000-8000-0000000000c0';
const ENVELOPE_HASH = 'e'.repeat(64);
const envelope = {
  model: 'claude-sonnet-5-5',
  effort: 'medium',
  max_tokens: 1000,
  output_instruction: 'Answer briefly.',
};
const SENTINEL_KEY = 'sk-ant-SENTINELKEY1234567890';
const SENTINEL_URL = 'postgres://user:SENTINELPASSWORD@db.example.invalid:5432/poppy';
const SENTINEL_TASK = 'SENTINEL-TASK-BODY-do-not-print';

const definition: WorkflowDefinition = { steps: [{ system: 'Be brief.', user: '{{task}}' }] };

const MANIFEST_ARGS = ['--workflows', 'wf', '--task-dir', 'tasks', '--envelope-hash', ENVELOPE_HASH];

describe('parseCli', () => {
  it('parses each command with its options', () => {
    expect(parseCli(['plan', ...MANIFEST_ARGS, '--direct'])).toMatchObject({
      command: 'plan',
      workflows: ['wf'],
      taskDir: 'tasks',
      envelopeHash: ENVELOPE_HASH,
      direct: true,
      live: false,
      maxWaitMinutes: 90,
    });
    expect(
      parseCli(['run', '--workflows', 'a', '--workflows', 'b', '--task-dir', 't', '--envelope-hash', 'h', '--live', '--state', 's', '--max-wait-minutes', '5']),
    ).toMatchObject({ command: 'run', workflows: ['a', 'b'], live: true, statePath: 's', maxWaitMinutes: 5 });
    expect(parseCli(['collect', '--state', 's'])).toMatchObject({ command: 'collect', statePath: 's' });
    expect(parseCli(['budget'])).toMatchObject({ command: 'budget' });
    expect(parseCli(['ref', 'def.json', '--task', 'task.txt'])).toMatchObject({
      command: 'ref',
      definitionPath: 'def.json',
      taskPath: 'task.txt',
    });
  });

  it.each([
    ['no command', []],
    ['an unknown command', ['bogus']],
    ['an unknown option', ['plan', ...MANIFEST_ARGS, '--bogus']],
    ['--live on plan', ['plan', ...MANIFEST_ARGS, '--live']],
    ['--state on plan', ['plan', ...MANIFEST_ARGS, '--state', 's']],
    ['--direct on budget', ['budget', '--direct']],
    ['--live on collect', ['collect', '--state', 's', '--live']],
    ['run --live without --state', ['run', ...MANIFEST_ARGS, '--live']],
    ['plan without options', ['plan']],
    ['collect without --state', ['collect']],
    ['collect with --workflows but no --task-dir', ['collect', '--state', 's', '--workflows', 'w']],
    ['ref without a path', ['ref']],
    ['an extra positional', ['budget', 'extra']],
    ['a zero wait limit', ['run', ...MANIFEST_ARGS, '--max-wait-minutes', '0']],
    ['a non-numeric wait limit', ['run', ...MANIFEST_ARGS, '--max-wait-minutes', 'soon']],
  ])('refuses %s with CliUsageError', (_label, argv) => {
    expect(() => parseCli(argv)).toThrow(CliUsageError);
  });
});

let dir: string;
let repoRoot: string;
let out: string[];
let err: string[];
let db: InMemoryBudgetDb;
let client: FakeModelClient;
let adaptersOpened: number;

const planDb: RunPlanDb = {
  findWorkflowVersionIdsByHarnessRef: async (ref) => [`wv-${ref.slice(0, 8)}`],
  findTaskIdsByCommitment: async (commitment) => [`task-${commitment.slice(0, 8)}`],
};
const envelopeDb: EnvelopeDb = {
  findEnvelopeByHash: async (hash) => (hash === ENVELOPE_HASH ? { envelope, arenaKind: 'arena-a' } : undefined),
};

const manifest: Manifest = {
  manifestHash: sha256Hex('manifest'),
  definitions: [{ file: 'wf0.json', definition, harnessRef: computeHarnessRef(definition) }],
  tasks: [{ file: 'task0.txt', text: SENTINEL_TASK, commitment: sha256Hex(SENTINEL_TASK) }],
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'runner-cli-'));
  repoRoot = join(dir, 'repo');
  mkdirSync(repoRoot);
  out = [];
  err = [];
  db = new InMemoryBudgetDb();
  db.seedCap(CAP_ID, 50_000_000n);
  client = new FakeModelClient({ outcomes: {}, countTokens: () => 100 });
  adaptersOpened = 0;
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function makeDeps(overrides: Partial<CliDeps> = {}): Partial<CliDeps> {
  const adapters: DatabaseAdapters = {
    budgetDb: db,
    planDb,
    envelopeDb,
    findCapRowId: async () => CAP_ID,
  };
  return {
    env: { RUNNER_ENVIRONMENT: 'test', ANTHROPIC_API_KEY: SENTINEL_KEY, DATABASE_URL: SENTINEL_URL },
    repoRoot,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    createAdapters: () => {
      adaptersOpened += 1;
      return adapters;
    },
    resolveCredential: async () => ({ source: 'env', apiKey: SENTINEL_KEY }),
    createModelClient: () => client,
    createOutputStore: () => ({
      write: async (_text, hash) => ({ key: `outputs/${hash}.txt` }),
      read: async () => '',
    }),
    clock: { now: () => 0, sleep: async () => undefined },
    tx: { env: { RUNNER_ENVIRONMENT: 'test' } },
    loadManifest: async () => manifest,
    ...overrides,
  };
}

function everything(): string {
  return [...out, ...err].join('\n');
}

describe('main help', () => {
  it('prints the usage to stdout and returns 0 for --help, -h and help, with or without a leading --', async () => {
    for (const argv of [['--help'], ['-h'], ['help'], ['--', '--help']]) {
      out.length = 0;
      err.length = 0;
      adaptersOpened = 0;
      expect(await main(argv, makeDeps()), argv.join(' ')).toBe(0);
      expect(out).toEqual([USAGE]);
      expect(err).toEqual([]);
      expect(adaptersOpened).toBe(0);
    }
  });

  it('drops one leading -- before parsing a command', async () => {
    expect(await main(['--', 'bogus'], makeDeps())).toBe(2);
    expect(err[0]).toBe('error: Unknown or missing command.');
  });
});

describe('main usage errors', () => {
  it('prints usage and returns 2 for an unknown command, an unknown option, plan --live and run --live without --state', async () => {
    const cases: string[][] = [
      ['bogus'],
      ['plan', ...MANIFEST_ARGS, '--bogus'],
      ['plan', ...MANIFEST_ARGS, '--live'],
      ['run', ...MANIFEST_ARGS, '--live'],
    ];
    for (const argv of cases) {
      out.length = 0;
      err.length = 0;
      expect(await main(argv, makeDeps())).toBe(2);
      expect(err).toContain(USAGE);
    }
    expect(adaptersOpened).toBe(0);
  });
});

describe('main dispatch', () => {
  it('ref prints the harness ref and commitment and opens no database', async () => {
    const defPath = join(dir, 'def.json');
    const taskPath = join(dir, 'task.txt');
    writeFileSync(defPath, JSON.stringify(definition));
    writeFileSync(taskPath, SENTINEL_TASK);
    expect(await main(['ref', defPath, '--task', taskPath], makeDeps())).toBe(0);
    expect(out).toEqual([
      `harnessRef: ${computeHarnessRef(definition)}\ntaskCommitment: ${sha256Hex(SENTINEL_TASK)}`,
    ]);
    expect(adaptersOpened).toBe(0);
    expect(client.calls).toHaveLength(0);
  });

  it('budget prints the report from the database', async () => {
    expect(await main(['budget'], makeDeps())).toBe(0);
    expect(out[0]).toContain('cap: 50000000 micro-USD');
    expect(out.some((l) => l.startsWith('remaining:'))).toBe(true);
    expect(client.calls).toHaveLength(0);
  });

  it('plan reports the plan, counts tokens only and writes nothing', async () => {
    expect(await main(['plan', ...MANIFEST_ARGS], makeDeps())).toBe(0);
    expect(out).toContain('run requests: 2');
    expect(client.calls.every((c) => c.kind === 'countTokens')).toBe(true);
    expect(client.calls.length).toBeGreaterThan(0);
    expect(db.reservations).toHaveLength(0);
    expect(db.runs).toHaveLength(0);
  });

  it('run without --live is a dry run', async () => {
    expect(await main(['run', ...MANIFEST_ARGS, '--direct'], makeDeps())).toBe(0);
    expect(out.some((l) => l.startsWith('dry run:'))).toBe(true);
    expect(client.calls.every((c) => c.kind === 'countTokens')).toBe(true);
    expect(db.reservations).toHaveLength(0);
  });

  it('run --live without RUNNER_ENVIRONMENT is refused before any call', async () => {
    const code = await main(
      ['run', ...MANIFEST_ARGS, '--live', '--state', join(dir, 'state.json')],
      makeDeps({ tx: { env: {} } }),
    );
    expect(code).toBe(20);
    expect(client.calls).toHaveLength(0);
    expect(db.reservations).toHaveLength(0);
  });

  it('collect with a missing state file is refused with no model call', async () => {
    const code = await main(['collect', '--state', join(dir, 'missing.json')], makeDeps());
    expect(code).toBe(27);
    expect(client.calls).toHaveLength(0);
  });
});

describe('main exit status', () => {
  it('gives BatchStillInProgressError its own status and every RunnerError its own code', async () => {
    const throwing = (error: Error) => makeDeps({
      createAdapters: () => {
        throw error;
      },
    });
    expect(await main(['budget'], throwing(new BatchStillInProgressError()))).toBe(EXIT_STILL_IN_PROGRESS);
    const codes = new Set(RUNNER_ERROR_CLASSES.map((c) => new c().exitCode));
    expect(codes.has(EXIT_STILL_IN_PROGRESS)).toBe(true);
    for (const Class of RUNNER_ERROR_CLASSES) {
      const error = new Class();
      err.length = 0;
      expect(await main(['budget'], throwing(error))).toBe(error.exitCode);
      expect(error.exitCode).not.toBe(0);
    }
  });

  it('returns 1 for an unknown failure and names only the error type', async () => {
    const code = await main(
      ['budget'],
      makeDeps({
        createAdapters: () => {
          throw new Error(`connect failed for ${SENTINEL_URL} with ${SENTINEL_KEY}`);
        },
      }),
    );
    expect(code).toBe(1);
    expect(err).toEqual(['error: unexpected failure (Error).']);
  });
});

describe('main output holds no secret', () => {
  it('prints no key, database URL or task text on success or failure', async () => {
    const taskPath = join(dir, 'task.txt');
    const defPath = join(dir, 'def.json');
    writeFileSync(taskPath, SENTINEL_TASK);
    writeFileSync(defPath, JSON.stringify(definition));
    await main(['plan', ...MANIFEST_ARGS], makeDeps());
    await main(['run', ...MANIFEST_ARGS], makeDeps());
    await main(['budget'], makeDeps());
    await main(['ref', defPath, '--task', taskPath], makeDeps());
    await main(['ref', join(dir, 'missing.json')], makeDeps());
    await main(['run', ...MANIFEST_ARGS, '--live', '--state', join(dir, 's.json')], makeDeps({ tx: { env: {} } }));
    await main(['collect', '--state', join(dir, 'missing.json')], makeDeps());
    await main(
      ['budget'],
      makeDeps({
        createAdapters: () => {
          throw new Error(`${SENTINEL_URL} ${SENTINEL_KEY}`);
        },
      }),
    );
    const text = everything();
    expect(text.length).toBeGreaterThan(0);
    for (const secret of [SENTINEL_KEY, SENTINEL_URL, 'SENTINELPASSWORD', SENTINEL_TASK]) {
      expect(text).not.toContain(secret);
    }
  });
});
