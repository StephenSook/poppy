/**
 * Round creation for a seeded arena. Creates the arena, its envelope, the task set (commitments
 * only, never a body), the workflows and the baseline, one round with its seats from the engine's
 * schedule, the side and verdict seeds, and one single-use invitation per voter.
 *
 * It writes zero ballots, zero reveals, zero evaluations and zero verdicts. Every row it creates
 * is marked seeded where the table has the flag. Task bodies and model outputs are never read
 * from the repo: this module takes commitments only, and runs come from the runner.
 */
import { randomBytes } from 'node:crypto';
import {
  buildSchedule,
  countedRoundSeed,
  createGenerator,
  createRoundState,
  isRetired,
  normalizeTaskBody,
  validatePlan,
  type RoundPlan,
} from '@poppy/engine';
import { inTransaction, iso, type Queryable } from './db.ts';
import { sha256Hex, type Deps } from './deps.ts';

const HASH = /^[0-9a-f]{64}$/;
/** The lifetime model-spend cap: 50 US dollars, in micro-USD. */
export const LIFETIME_CAP_MICRO_USD = 50_000_000n;
/** Rows per write transaction stay far below the 3,000-row DSQL cap: at most 2 rows per item. */
const BATCH_ITEMS = 1000;

/** One raw invitation code. Voter and judge codes both come from here. Only the hash is stored. */
function newInvitationCode(): string {
  return randomBytes(16).toString('base64url');
}

export interface WorkflowSeed {
  readonly name: string;
  /** Where the workflow's harness is pinned, for example a commit or a manifest hash. */
  readonly harnessRef: string;
}

export interface RoundSeedInput {
  readonly arena: { readonly kind: string; readonly name: string; readonly summary: string };
  /** The arena envelope: the fixed run settings every workflow runs under. */
  readonly envelope: Record<string, unknown>;
  /** SHA-256 hex of each sealed task body, in task order. Bodies stay sealed outside the repo. */
  readonly taskCommitments: readonly string[];
  readonly workflows: readonly WorkflowSeed[];
  readonly baseline: WorkflowSeed;
  readonly plan: RoundPlan;
  /** Epoch milliseconds. */
  readonly roundDeadline: number;
  readonly exclusionRules?: readonly unknown[];
  /**
   * Bodies of the arena's practice tasks. Run-time input only: never read from the repo. When given
   * and the arena has no practice set yet, one retired 'practice' set is created from them.
   */
  readonly practiceTaskBodies?: readonly string[];
  /** How many single-use judge invitation codes to create for the seeded round. Default 0. */
  readonly judgeCodeCount?: number;
  /** Epoch milliseconds. Required when judgeCodeCount is above 0. */
  readonly judgeCodeExpiresAt?: number;
}

export interface RoundSeedResult {
  readonly arenaId: string;
  readonly roundId: string;
  readonly workflowVersionIds: readonly string[];
  readonly baselineVersionId: string;
  readonly taskIds: readonly string[];
  /** Shown once. Only their SHA-256 hashes are stored. */
  readonly invitationCodes: readonly string[];
  /** Shown once. Only their SHA-256 hashes are stored. Empty when judgeCodeCount is 0. */
  readonly judgeInvitationCodes: readonly string[];
}

export class SeedInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeedInputError';
  }
}

/** Keys sorted at every depth, so one envelope always has one hash. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.keys(value)
      .sort()
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

/** The task-set hash on the round card: SHA-256 of the task commitments in task order, one per line. */
export function taskSetHash(commitments: readonly string[]): string {
  return sha256Hex(commitments.join('\n'));
}

function check(input: RoundSeedInput): RoundPlan {
  const plan = validatePlan(input.plan);
  if (!plan.ok) {
    throw new SeedInputError(`The plan is not valid: ${plan.error.message}`);
  }
  if (input.taskCommitments.length !== plan.value.tasksPerWorkflow) {
    throw new SeedInputError('taskCommitments must hold one commitment per task in the plan.');
  }
  if (!input.taskCommitments.every((c) => HASH.test(c)) || new Set(input.taskCommitments).size !== input.taskCommitments.length) {
    throw new SeedInputError('Each task commitment must be a distinct lowercase SHA-256 hex string.');
  }
  if (input.workflows.length !== plan.value.workflowsPerArena) {
    throw new SeedInputError('workflows must hold one entry per workflow in the plan.');
  }
  if (!Number.isFinite(input.roundDeadline)) {
    throw new SeedInputError('roundDeadline must be a time.');
  }
  const bodies = input.practiceTaskBodies;
  if (bodies !== undefined) {
    if (!bodies.every((b) => typeof b === 'string' && b.trim().length > 0)) {
      throw new SeedInputError('Each practice task body must be a non-empty string.');
    }
    if (new Set(bodies.map((b) => normalizeTaskBody(b))).size !== bodies.length) {
      throw new SeedInputError('Practice task bodies must be distinct.');
    }
  }
  const judgeCount = input.judgeCodeCount ?? 0;
  if (!Number.isInteger(judgeCount) || judgeCount < 0) {
    throw new SeedInputError('judgeCodeCount must be a whole number of zero or more.');
  }
  if (judgeCount > 0 && (input.judgeCodeExpiresAt === undefined || !Number.isFinite(input.judgeCodeExpiresAt))) {
    throw new SeedInputError('judgeCodeExpiresAt is required when judgeCodeCount is above 0.');
  }
  for (const text of [input.arena.kind, input.arena.name, ...input.workflows.map((w) => w.name), input.baseline.name]) {
    if (text.trim().length === 0) {
      throw new SeedInputError('Names must not be empty.');
    }
  }
  return plan.value;
}

async function one<T>(q: Queryable, text: string, values: readonly unknown[]): Promise<T | undefined> {
  return (await q.query<T & Record<string, unknown>>(text, values as unknown[])).rows[0];
}

/** Creates one ready round and its invitations in one write transaction (well under 3,000 rows). */
export async function seedRound(deps: Deps, input: RoundSeedInput): Promise<RoundSeedResult> {
  const plan = check(input);
  const now = deps.clock();
  if (input.roundDeadline <= now) {
    throw new SeedInputError('roundDeadline must be in the future.');
  }
  if ((input.judgeCodeCount ?? 0) > 0 && (input.judgeCodeExpiresAt as number) <= now) {
    throw new SeedInputError('judgeCodeExpiresAt must be in the future.');
  }

  const sideSeedValue = randomBytes(32).toString('hex');
  const sideSeed = countedRoundSeed(sideSeedValue);
  if (!sideSeed.ok) {
    throw new Error('side seed refused');
  }
  const scheduleGenerator = createGenerator(`${sideSeedValue}:schedule`);
  if (!scheduleGenerator.ok) {
    throw new Error('generator refused');
  }
  const schedule = buildSchedule(plan, scheduleGenerator.value);
  if (!schedule.ok) {
    throw new SeedInputError(`The engine refused the schedule: ${schedule.error.message}`);
  }
  const verdictSeed = randomBytes(32).toString('hex');
  const invitationCodes = Array.from({ length: plan.seats }, newInvitationCode);

  const ids = {
    round: deps.newId(),
    taskSet: deps.newId(),
    tasks: input.taskCommitments.map(() => deps.newId()),
    versions: input.workflows.map(() => deps.newId()),
    baselineVersion: deps.newId(),
  };

  const state = createRoundState(
    plan,
    schedule.value,
    ids.versions,
    ids.tasks,
    input.roundDeadline,
    input.exclusionRules as Parameters<typeof createRoundState>[5],
  );
  if (!state.ok) {
    throw new SeedInputError(`The engine refused the round: ${state.error.message}`);
  }

  const envelopeText = canonicalJson(input.envelope);
  const envelopeHash = sha256Hex(envelopeText);
  const at = iso(now);

  const arenaId = await inTransaction(deps.pool, async (tx) => {
    const cap = await one(tx, 'SELECT id FROM model_budget_cap LIMIT 1', []);
    if (cap === undefined) {
      await tx.query('INSERT INTO model_budget_cap (id, cap_micro_usd, created_at) VALUES ($1, $2, $3)', [
        deps.newId(),
        LIFETIME_CAP_MICRO_USD.toString(),
        at,
      ]);
    }

    const existingArena = await one<{ id: string }>(tx, 'SELECT id FROM arenas WHERE arena_kind = $1', [input.arena.kind]);
    const arena = existingArena?.id ?? deps.newId();
    if (existingArena === undefined) {
      await tx.query(
        'INSERT INTO arenas (id, arena_kind, name, summary, seeded, created_at) VALUES ($1, $2, $3, $4, true, $5)',
        [arena, input.arena.kind, input.arena.name, input.arena.summary, at],
      );
    }

    const existingEnvelope = await one<{ id: string }>(tx, 'SELECT id FROM arena_envelopes WHERE envelope_hash = $1', [
      envelopeHash,
    ]);
    const envelopeId = existingEnvelope?.id ?? deps.newId();
    if (existingEnvelope === undefined) {
      await tx.query(
        'INSERT INTO arena_envelopes (id, arena_kind, envelope, envelope_hash, created_at) VALUES ($1, $2, $3, $4, $5)',
        [envelopeId, input.arena.kind, envelopeText, envelopeHash, at],
      );
    }

    await tx.query(
      `INSERT INTO task_sets (id, arena_kind, class, created_at) VALUES ($1, $2, 'qualification', $3)`,
      [ids.taskSet, input.arena.kind, at],
    );
    for (const [index, commitment] of input.taskCommitments.entries()) {
      await tx.query('INSERT INTO tasks (id, task_set_id, commitment, created_at) VALUES ($1, $2, $3, $4)', [
        ids.tasks[index],
        ids.taskSet,
        commitment,
        at,
      ]);
    }

    // The operator account that registers seeded workflows. Seeded rows are labelled by name.
    const operator = deps.newId();
    await tx.query('INSERT INTO account_links (id, cognito_sub, participant_id, created_at) VALUES ($1, $2, NULL, $3)', [
      operator,
      `seed-operator:${operator}`,
      at,
    ]);
    const register = async (workflow: WorkflowSeed, versionId: string) => {
      const workflowId = deps.newId();
      await tx.query(
        'INSERT INTO workflows (id, creator_account_id, name, arena_kind, created_at) VALUES ($1, $2, $3, $4, $5)',
        [workflowId, operator, workflow.name, input.arena.kind, at],
      );
      await tx.query(
        `INSERT INTO workflow_versions (id, workflow_id, version_number, harness_ref, registered_at)
         VALUES ($1, $2, 1, $3, $4)`,
        [versionId, workflowId, workflow.harnessRef, at],
      );
    };
    for (const [index, workflow] of input.workflows.entries()) {
      await register(workflow, ids.versions[index] as string);
    }
    await register(input.baseline, ids.baselineVersion);

    await tx.query(
      `INSERT INTO rounds (id, arena_id, task_set_id, task_set_hash, envelope_id, envelope_hash, baseline_version_id,
                           workflow_version_ids, task_ids, plan, exclusion_rules, round_deadline, seed_commitment,
                           closed, seeded, ready_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, false, true, NULL, $14)`,
      [
        ids.round,
        arena,
        ids.taskSet,
        taskSetHash(input.taskCommitments),
        envelopeId,
        envelopeHash,
        ids.baselineVersion,
        JSON.stringify(ids.versions),
        JSON.stringify(ids.tasks),
        JSON.stringify(plan),
        input.exclusionRules === undefined ? null : JSON.stringify(input.exclusionRules),
        iso(input.roundDeadline),
        sha256Hex(verdictSeed),
        at,
      ],
    );
    await tx.query('INSERT INTO sealed.side_seeds (round_id, seed, created_at) VALUES ($1, $2, $3)', [
      ids.round,
      sideSeedValue,
      at,
    ]);
    await tx.query('INSERT INTO sealed.verdict_seeds (round_id, seed, created_at) VALUES ($1, $2, $3)', [
      ids.round,
      verdictSeed,
      at,
    ]);
    for (const [seq, seat] of state.value.seats.entries()) {
      await tx.query(
        `INSERT INTO seats (id, round_id, engine_seat_id, seq, participant_id, schedule, status, assigned_at,
                            seat_deadline, replaces_seat_id, created_at)
         VALUES ($1, $2, $3, $4, NULL, $5, $6, NULL, NULL, NULL, $7)`,
        [deps.newId(), ids.round, seat.seatId, seq, JSON.stringify(seat.ballots), seat.status, at],
      );
    }
    for (const code of invitationCodes) {
      const participant = deps.newId();
      await tx.query('INSERT INTO participants (id, created_at) VALUES ($1, $2)', [participant, at]);
      await tx.query(
        'INSERT INTO invitations (id, code_hash, participant_id, created_at) VALUES ($1, $2, $3, $4)',
        [deps.newId(), sha256Hex(code), participant, at],
      );
    }
    // Ready only once every row above exists, so a half-created round is never loaded.
    await tx.query('UPDATE rounds SET ready_at = $2 WHERE id = $1', [ids.round, at]);
    return arena;
  });

  if (input.practiceTaskBodies !== undefined && input.practiceTaskBodies.length > 0) {
    await seedPracticeSet(deps, input.arena.kind, input.practiceTaskBodies, at);
  }
  const judgeInvitationCodes = await seedJudgeInvitations(
    deps,
    ids.round,
    input.judgeCodeCount ?? 0,
    input.judgeCodeExpiresAt,
    at,
  );

  return {
    arenaId,
    roundId: ids.round,
    workflowVersionIds: ids.versions,
    baselineVersionId: ids.baselineVersion,
    taskIds: ids.tasks,
    invitationCodes,
    judgeInvitationCodes,
  };
}

export interface PracticeSeedInput {
  /** The arena's opaque kind, the same value its round was seeded with. */
  readonly arenaKind: string;
  /** An existing, ready round of that arena. The judge codes are tied to it. */
  readonly roundId: string;
  /** Run-time input only: never read from the repo. */
  readonly practiceTaskBodies: readonly string[];
  readonly judgeCodeCount: number;
  /** Epoch milliseconds. */
  readonly judgeCodeExpiresAt: number;
}

/**
 * Adds the arena's retired practice set and single-use judge codes to an existing round, so a
 * round that is already collecting votes keeps its id and its voters' links. It creates no round,
 * no seat, no voter invitation and no ballot. Returns the judge codes, shown once.
 */
export async function seedPracticeForRound(deps: Deps, input: PracticeSeedInput): Promise<readonly string[]> {
  const bodies = input.practiceTaskBodies;
  if (bodies.length === 0 || !bodies.every((b) => typeof b === 'string' && b.trim().length > 0)) {
    throw new SeedInputError('Give at least one practice task body, each a non-empty string.');
  }
  if (new Set(bodies.map((b) => normalizeTaskBody(b))).size !== bodies.length) {
    throw new SeedInputError('Practice task bodies must be distinct.');
  }
  if (!Number.isInteger(input.judgeCodeCount) || input.judgeCodeCount < 1) {
    throw new SeedInputError('judgeCodeCount must be a whole number of one or more.');
  }
  const now = deps.clock();
  if (!Number.isFinite(input.judgeCodeExpiresAt) || input.judgeCodeExpiresAt <= now) {
    throw new SeedInputError('judgeCodeExpiresAt must be a time in the future.');
  }
  const round = await one<{ arena_kind: string }>(
    deps.pool,
    'SELECT a.arena_kind FROM rounds r JOIN arenas a ON a.id = r.arena_id WHERE r.id = $1 AND r.ready_at IS NOT NULL',
    [input.roundId],
  );
  if (round === undefined || round.arena_kind !== input.arenaKind) {
    throw new SeedInputError('roundId must name a ready round of this arena.');
  }
  const at = iso(now);
  await seedPracticeSet(deps, input.arenaKind, bodies, at);
  return seedJudgeInvitations(deps, input.roundId, input.judgeCodeCount, input.judgeCodeExpiresAt, at);
}

/** The most spare voter invitations one call may create. */
export const MAX_SPARE_VOTER_INVITATIONS = 100;

/**
 * Creates spare single-use voter invitations, so a voter who leaves a seat can be replaced once the
 * seat's hold ends. A voter invitation is not tied to a round: the round comes from the voter's link.
 * It writes one participant and one invitation per code in one transaction, stores only the code
 * hashes, and creates no round, no seat and no ballot. Returns the codes, shown once.
 */
export async function seedVoterInvitations(deps: Deps, count: number): Promise<readonly string[]> {
  if (!Number.isInteger(count) || count < 1 || count > MAX_SPARE_VOTER_INVITATIONS) {
    throw new SeedInputError(`count must be a whole number from 1 to ${String(MAX_SPARE_VOTER_INVITATIONS)}.`);
  }
  const at = iso(deps.clock());
  const codes = Array.from({ length: count }, newInvitationCode);
  await inTransaction(deps.pool, async (tx) => {
    for (const code of codes) {
      const participant = deps.newId();
      await tx.query('INSERT INTO participants (id, created_at) VALUES ($1, $2)', [participant, at]);
      await tx.query(
        'INSERT INTO invitations (id, code_hash, participant_id, created_at) VALUES ($1, $2, $3, $4)',
        [deps.newId(), sha256Hex(code), participant, at],
      );
    }
  });
  return codes;
}

/**
 * Creates the arena's one retired 'practice' task set, unless the arena already has one. Each step
 * is its own write transaction, and no transaction mixes DDL with DML (there is none here):
 * 1. look up (arena_kind, class = 'practice'), and create the open set if none exists;
 * 2. write tasks and sealed bodies in batches of at most BATCH_ITEMS (2 rows each);
 * 3. retire the set once the engine's isRetired accepts the bodies against their commitments.
 * The commitment is sha256Hex(body), the hash the engine's isRetired and buildPracticePair check
 * uses. The bodies come from the run-time input and are written only to the database.
 */
async function seedPracticeSet(deps: Deps, arenaKind: string, bodies: readonly string[], at: string): Promise<void> {
  const setId = deps.newId();
  const created = await inTransaction(deps.pool, async (tx) => {
    const existing = await one<{ id: string; retired_at: unknown }>(
      tx,
      `SELECT id, retired_at FROM task_sets WHERE arena_kind = $1 AND class = 'practice' LIMIT 1`,
      [arenaKind],
    );
    if (existing !== undefined) {
      if (existing.retired_at === null) {
        throw new SeedInputError('The arena has a practice set that is not retired. Resolve it before seeding again.');
      }
      return false;
    }
    await tx.query(`INSERT INTO task_sets (id, arena_kind, class, created_at) VALUES ($1, $2, 'practice', $3)`, [
      setId,
      arenaKind,
      at,
    ]);
    return true;
  });
  if (!created) {
    return;
  }

  const tasks = bodies.map((body) => ({ id: deps.newId(), body, commitment: sha256Hex(body) }));
  for (let start = 0; start < tasks.length; start += BATCH_ITEMS) {
    const batch = tasks.slice(start, start + BATCH_ITEMS);
    await inTransaction(deps.pool, async (tx) => {
      for (const task of batch) {
        await tx.query('INSERT INTO tasks (id, task_set_id, commitment, created_at) VALUES ($1, $2, $3, $4)', [
          task.id,
          setId,
          task.commitment,
          at,
        ]);
        await tx.query(
          `INSERT INTO sealed.task_bodies (task_id, task_set_id, body, commitment_salt, fold_hash, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [task.id, setId, task.body, randomBytes(16).toString('hex'), sha256Hex(normalizeTaskBody(task.body)), at],
        );
      }
    });
  }

  await inTransaction(deps.pool, async (tx) => {
    const set = await one<{ retired_at: unknown }>(tx, 'SELECT retired_at FROM task_sets WHERE id = $1', [setId]);
    if (set === undefined || set.retired_at !== null) {
      return;
    }
    const retirable = {
      id: setId,
      commitments: tasks.map((t) => ({ taskId: t.id, commitment: t.commitment })),
      retirement: { taskSetId: setId, revealed: tasks.map((t) => ({ taskId: t.id, body: t.body })) },
    };
    if (!isRetired(retirable, sha256Hex)) {
      throw new SeedInputError('The practice bodies do not match their commitments.');
    }
    await tx.query('UPDATE task_sets SET retired_at = $2, retirement_salt = $3 WHERE id = $1', [
      setId,
      at,
      randomBytes(16).toString('hex'),
    ]);
  });
}

/** Creates one judge invitation per code, in batches. Stores code hashes only. Never creates a ballot. */
async function seedJudgeInvitations(
  deps: Deps,
  roundId: string,
  count: number,
  expiresAt: number | undefined,
  at: string,
): Promise<readonly string[]> {
  if (count === 0 || expiresAt === undefined) {
    return [];
  }
  const codes = Array.from({ length: count }, newInvitationCode);
  const expires = iso(expiresAt);
  for (let start = 0; start < codes.length; start += BATCH_ITEMS) {
    const batch = codes.slice(start, start + BATCH_ITEMS).map((code) => ({
      hash: sha256Hex(code),
      link: deps.newId(),
      invitation: deps.newId(),
    }));
    await inTransaction(deps.pool, async (tx) => {
      for (const row of batch) {
        // Seeded judge accounts are labelled by their cognito_sub, as the seeded operator is.
        await tx.query(
          'INSERT INTO account_links (id, cognito_sub, participant_id, created_at) VALUES ($1, $2, NULL, $3)',
          [row.link, `seed-judge:${row.link}`, at],
        );
        await tx.query(
          `INSERT INTO judge_invitations (id, code_hash, round_id, account_link_id, redeemed_at, created_at, expires_at)
           VALUES ($1, $2, $3, $4, NULL, $5, $6)`,
          [row.invitation, row.hash, roundId, row.link, at, expires],
        );
      }
    });
  }
  return codes;
}
