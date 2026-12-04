/**
 * Practice coverage: caller classes, payment isolation and blinding of the new response schemas.
 *
 * Feature: practice, Coverage
 * Part A (no database): the judge caller class group holds only X3 and X4, and no payment route
 * is reachable by a judge.
 * Part B (no database): each new response schema passes checkSchemaKeys, and a valid instance
 * (parsed through the contract schema) has no forbidden key.
 * Part C (database, TEST_DATABASE_URL): a judge token on any payment route in the app is refused
 * with 401 or 403.
 *
 * PAYMENT ROUTES ARE NOT ON THIS BRANCH. The registry holds only the public, voter and judge
 * groups. Part A therefore asserts the judge group is exactly the two practice routes, and
 * Part C is skipped with that note. If a payment route is added to the registry, both parts
 * start covering it with no change here.
 *
 * Every id, token and output below is a synthetic TEST FIXTURE. None is a real vote or user.
 *
 * **Validates: Requirements 6.4, 11.6**
 */
import { randomUUID } from 'node:crypto';
import {
  NextPracticePairResponse,
  PRACTICE_PATHS,
  PracticeBallotResponse,
  RevealResponse,
  checkSchemaKeys,
  findForbiddenKeys,
  registry,
  shippedRoutes,
} from '@poppy/contract';
import type { z } from 'zod';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/deps.ts';
import { HAS_DB, call, makeWorld, seeded, type TestWorld } from './helpers.ts';

const PAYMENT_WORDS = ['checkout', 'payment', 'credit', 'payout', 'stripe'] as const;
const isPaymentPath = (path: string): boolean => PAYMENT_WORDS.some((w) => path.toLowerCase().includes(w));

const paymentRoutes = shippedRoutes.filter((r) => isPaymentPath(r.path));

// ---------------------------------------------------------------------------------------------
// Part A
// ---------------------------------------------------------------------------------------------

describe('Feature: practice, coverage Part A: judge caller class (no database)', () => {
  const judgeGroup = registry.shippedGroups.find((g) => g.name === 'judge');

  it('the judge group exists and holds only X3 and X4', () => {
    expect(judgeGroup).toBeDefined();
    const ids = (judgeGroup?.routes ?? []).map((r) => r.id).sort();
    expect(ids).toEqual(
      [`get ${PRACTICE_PATHS.nextPair}`, `post ${PRACTICE_PATHS.ballots}`].sort(),
    );
  });

  it('the judge caller class is held by exactly the judge group routes, and by no other route', () => {
    const judgeRoutes = shippedRoutes.filter((r) => r.callerClass === 'judge').map((r) => r.id).sort();
    expect(judgeRoutes).toEqual((judgeGroup?.routes ?? []).map((r) => r.id).sort());
    expect(judgeRoutes).toHaveLength(2);
  });

  it('no judge route is a payment route', () => {
    for (const route of judgeGroup?.routes ?? []) {
      expect(isPaymentPath(route.path), route.path).toBe(false);
    }
  });

  it('every payment route that exists is not in the judge class (none exist on this branch)', () => {
    // Documented: payment routes are not on this branch, so this list is empty today.
    expect(paymentRoutes.map((r) => r.id)).toEqual([]);
    for (const route of paymentRoutes) {
      expect(route.callerClass, route.id).not.toBe('judge');
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Part B
// ---------------------------------------------------------------------------------------------

const PAIR = {
  pairId: 'fixture-pair-1',
  leftOutputId: 'fixture-output-a',
  rightOutputId: 'fixture-output-b',
  leftOutput: 'TEST FIXTURE left output',
  rightOutput: 'TEST FIXTURE right output',
};

const instances: ReadonlyArray<{ label: string; id: string; schema: z.ZodType; value: unknown }> = [
  {
    label: 'NextPracticePairResponse',
    id: 'NextPracticePairResponse',
    schema: NextPracticePairResponse,
    value: { requestId: 'fixture-req', pair: PAIR, ballotToken: 'fixture-ballot-token' },
  },
  {
    label: 'PracticeBallotResponse',
    id: 'PracticeBallotResponse',
    schema: PracticeBallotResponse,
    value: { requestId: 'fixture-req', recorded: true, reveal: { workflowOutputId: 'fixture-output-a' } },
  },
  {
    label: 'RevealResponse available:false',
    id: 'RevealResponse',
    schema: RevealResponse,
    value: { requestId: 'fixture-req', available: false },
  },
  {
    label: 'RevealResponse available:true',
    id: 'RevealResponse',
    schema: RevealResponse,
    value: {
      requestId: 'fixture-req',
      available: true,
      ballots: [{ pairId: 'fixture-pair-1', choice: 'left', workflowOutputId: 'fixture-output-a' }],
    },
  },
];

describe('Feature: practice, coverage Part B: response schemas hold no forbidden key (no database)', () => {
  for (const { label, id, schema, value } of instances) {
    it(`${label}: checkSchemaKeys passes`, () => {
      expect(checkSchemaKeys(schema, id)).toEqual({ ok: true, offending: [], missingAllowlist: false });
    });

    it(`${label}: a valid instance parses and findForbiddenKeys returns []`, () => {
      const parsed = schema.safeParse(value);
      expect(parsed.success).toBe(true);
      if (!parsed.success) return;
      expect(findForbiddenKeys(parsed.data, { schemaId: id })).toEqual([]);
    });
  }

  it('the guard is not vacuous: an added forbidden key is reported on a practice instance', () => {
    const bad = { requestId: 'fixture-req', recorded: true, reveal: { workflowOutputId: 'x' }, workflowId: 'w' };
    expect(findForbiddenKeys(bad, { schemaId: 'PracticeBallotResponse' })).toEqual(['workflowId']);
  });
});

// ---------------------------------------------------------------------------------------------
// Part C
// ---------------------------------------------------------------------------------------------

const RUN_C = HAS_DB && paymentRoutes.length > 0;

describe.skipIf(!RUN_C)('Feature: practice, coverage Part C: judge token on payment routes (database)', () => {
  let world: TestWorld;
  let judgeToken: string;

  beforeAll(async () => {
    world = makeWorld();
    const round = await seeded(world);
    const at = new Date(world.clock.now).toISOString();
    const accountLinkId = randomUUID();
    await world.deps.pool.query('INSERT INTO account_links (id, cognito_sub, created_at) VALUES ($1, $2, $3)', [
      accountLinkId,
      `test-judge-${accountLinkId}`,
      at,
    ]);
    judgeToken = world.deps.newToken();
    await world.deps.pool.query(
      `INSERT INTO judge_sessions (id, round_id, account_link_id, token_hash, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        randomUUID(),
        round.roundId,
        accountLinkId,
        sha256Hex(judgeToken),
        at,
        new Date(world.clock.now + world.deps.sessionTtlMs).toISOString(),
      ],
    );
  });

  afterAll(async () => {
    await world.close();
  });

  it('every payment route refuses a judge token with 401 or 403', async () => {
    for (const route of paymentRoutes) {
      const path = route.path.replace(/\{[^}]+\}/g, () => randomUUID());
      const result = await call(world, route.method.toUpperCase(), path, {
        token: judgeToken,
        ...(route.method === 'post' ? { body: {}, headers: { 'idempotency-key': `fixture-${randomUUID()}` } } : {}),
      });
      expect([401, 403], `${route.id} gave ${result.status}`).toContain(result.status);
    }
  });
});

// A visible, counted note when Part C cannot run, so the skip is never silent.
describe('Feature: practice, coverage Part C status', () => {
  it('records why Part C runs or is skipped', () => {
    const reason =
      paymentRoutes.length === 0
        ? 'skipped: no payment routes exist on this branch'
        : HAS_DB
          ? 'runs'
          : 'skipped: TEST_DATABASE_URL is not set';
    expect(['runs', 'skipped: no payment routes exist on this branch', 'skipped: TEST_DATABASE_URL is not set']).toContain(
      reason,
    );
    expect(RUN_C).toBe(reason === 'runs');
  });
});
