import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { RoundCardResponse, RoundStatusSchema, VerdictResponse, collectSchemaKeys } from '../src/index.js';

const NUM_RUNS = 100;

/**
 * Feature: api-contract, Property 9: The verdict routes return nothing for a round that is not complete
 *
 * **Validates: Requirements 10.9, 10.10, 12.7**
 *
 * Schema-level part only. The 404 for an open, closed or unknown round needs handlers and belongs
 * to services/api. The engine-error side (VerdictGateError to not-found) is covered by task 10.
 */
const title = 'Feature: api-contract, Property 9: The verdict routes return nothing for a round that is not complete';

const idArb = fc.string({ minLength: 1, maxLength: 40 });
const hashArb = fc.stringMatching(/^[0-9a-f]{64}$/);
const posIntArb = fc.integer({ min: 1, max: 1000 });
const planArb = fc.record({
  workflowsPerArena: posIntArb,
  tasksPerWorkflow: posIntArb,
  countedBallotsPerTaskPerWorkflow: posIntArb,
  seats: posIntArb,
  ballotsPerSeat: posIntArb,
  tasksPerWorkflowPerSeat: posIntArb,
});
const validVerdictArb = fc.record({
  requestId: idArb,
  roundId: idArb,
  arenaId: idArb,
  roundStatus: fc.constant('complete'),
  ratingVerdictText: fc.string({ minLength: 1, maxLength: 200 }),
  recompute: fc.record({
    plan: planArb,
    workflowIds: fc.array(idArb, { maxLength: 5 }),
    taskIds: fc.array(idArb, { maxLength: 5 }),
    records: fc.array(
      fc.record({ taskId: idArb, workflowId: idArb, result: fc.constantFrom('workflow', 'baseline', 'tie') }),
      { maxLength: 8 },
    ),
    attempts: fc.array(
      fc.record({ workflowId: idArb, attemptNumber: fc.constantFrom(1, 2) }),
      { maxLength: 5 },
    ),
    resampleCount: posIntArb,
    seed: idArb,
    seedCommitment: hashArb,
  }),
});

/** Any value that is not the string 'complete': other statuses, near-misses and arbitrary junk. */
const notCompleteArb = fc.oneof(
  fc.constantFrom('open', 'closed', 'Complete', 'COMPLETE', 'completed', ' complete', 'complete ', ''),
  fc.string().filter((s) => s !== 'complete'),
  fc.constantFrom(null, undefined, 0, 1, true, false),
  fc.array(fc.string(), { maxLength: 2 }),
);

const FORBIDDEN_IN_VERDICT = ['pairId', 'ballotToken', 'seatId', 'side', 'sideLabel', 'left', 'right', 'choice'];
const CARD_FORBIDDEN = ['recompute', 'ratingVerdictText', 'seed'];

describe(title, () => {
  it(`${title} (a complete round parses, and the generated valid verdicts are accepted)`, () => {
    fc.assert(
      fc.property(validVerdictArb, (v) => {
        const r = VerdictResponse.safeParse(v);
        expect(r.success).toBe(true);
        expect(r.data?.roundStatus).toBe('complete');
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (VerdictResponse rejects any roundStatus other than complete)`, () => {
    fc.assert(
      fc.property(validVerdictArb, notCompleteArb, (v, status) => {
        expect(VerdictResponse.safeParse({ ...v, roundStatus: status }).success).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (a missing roundStatus is rejected, and every non-complete engine status is rejected)`, () => {
    fc.assert(
      fc.property(validVerdictArb, (v) => {
        const { roundStatus: _omit, ...rest } = v;
        expect(VerdictResponse.safeParse(rest).success).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
    for (const status of RoundStatusSchema.options.filter((s) => s !== 'complete')) {
      expect(status === 'open' || status === 'closed').toBe(true);
      fc.assert(
        fc.property(validVerdictArb, (v) => VerdictResponse.safeParse({ ...v, roundStatus: status }).success === false),
        { numRuns: NUM_RUNS },
      );
    }
  });

  it(`${title} (no schema of the round card carries recompute, ratingVerdictText or seed)`, () => {
    const keys = collectSchemaKeys(RoundCardResponse);
    for (const k of CARD_FORBIDDEN) expect(keys.has(k), `RoundCardResponse holds ${k}`).toBe(false);
    // The round card holds the commitment, never the seed itself.
    expect(keys.has('seedCommitment')).toBe(true);

    // Parsed output never carries those keys either, whatever extra input is sent.
    fc.assert(
      fc.property(
        idArb,
        idArb,
        planArb,
        hashArb,
        fc.constantFrom(...RoundStatusSchema.options),
        fc.string({ minLength: 1 }),
        (roundId, arenaId, plan, hash, state, extra) => {
          const r = RoundCardResponse.safeParse({
            requestId: 'r',
            roundId,
            arenaId,
            plan,
            deadlineAt: '2030-01-01T00:00:00.000Z',
            envelopeHash: hash,
            taskSetHash: hash,
            seedCommitment: hash,
            state,
            seeded: false,
            recompute: { seed: extra },
            ratingVerdictText: extra,
            seed: extra,
          });
          expect(r.success).toBe(true);
          const out = r.data as Record<string, unknown>;
          for (const k of CARD_FORBIDDEN) expect(k in out, `output holds ${k}`).toBe(false);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (the verdict schema holds no pair id, ballot token, seat id or side label at any depth)`, () => {
    const keys = collectSchemaKeys(VerdictResponse);
    for (const k of FORBIDDEN_IN_VERDICT) expect(keys.has(k), `VerdictResponse holds ${k}`).toBe(false);
    for (const k of keys) expect(/^side/i.test(k), `side-like key ${k}`).toBe(false);

    // Parsed output drops such keys at every record depth, whatever extra input is sent.
    fc.assert(
      fc.property(validVerdictArb, idArb, (v, extra) => {
        const polluted = {
          ...v,
          pairId: extra,
          ballotToken: extra,
          seatId: extra,
          side: 'left',
          recompute: {
            ...v.recompute,
            records: v.recompute.records.map((rec) => ({
              ...rec,
              pairId: extra,
              ballotToken: extra,
              seatId: extra,
              side: 'left',
              choice: 'left',
            })),
          },
        };
        const r = VerdictResponse.safeParse(polluted);
        expect(r.success).toBe(true);
        const out = JSON.stringify(r.data);
        for (const k of ['pairId', 'ballotToken', 'seatId', 'side', 'choice']) {
          expect(out.includes(`"${k}":`), `output holds ${k}`).toBe(false);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
