import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BallotRecordedResponse,
  NextPairResponse,
  SeatProgressResponse,
  SeatResponse,
  collectSchemaKeys,
} from '../src/index.js';

const NUM_RUNS = 100;

/**
 * Feature: api-contract, Property 8: Seat-done, ballot-recorded and progress responses carry no tally
 *
 * **Validates: Requirements 10.7, 10.8, 10.12**
 *
 * Schema-level part only. The live-body part (same body for left, right and tie) belongs to services/api.
 */
const TALLY_KEYS = [
  'left',
  'right',
  'tie',
  'workflowWins',
  'baselineWins',
  'total',
  'perWorkflow',
  'perTask',
] as const;

const seatDoneBranch = NextPairResponse.options.find((o) => o.shape.status.value === 'seat-done');
if (seatDoneBranch === undefined) throw new Error('NextPairResponse has no seat-done branch');

const schemas = {
  'NextPairResponse seat-done branch': seatDoneBranch,
  BallotRecordedResponse,
  SeatResponse,
  SeatProgressResponse,
} as const;

const title = 'Feature: api-contract, Property 8: Seat-done, ballot-recorded and progress responses carry no tally';

const idArb = fc.string({ minLength: 1, maxLength: 40 });
const tallyKeyArb = fc.constantFrom(...TALLY_KEYS);
const tallyValueArb = fc.oneof(fc.nat(), fc.string(), fc.dictionary(fc.string({ maxLength: 8 }), fc.nat()));
const timeArb = fc
  .date({ min: new Date('2000-01-01T00:00:00.000Z'), max: new Date('2100-01-01T00:00:00.000Z'), noInvalidDate: true })
  .map((d) => d.toISOString());
const seatArb = fc.record({
  status: fc.constantFrom('open', 'finished', 'expired'),
  castCount: fc.nat(1000),
  ballotCount: fc.nat(1000),
  deadlineAt: timeArb,
});
const choiceArb = fc.constantFrom('left', 'right', 'tie');

describe(title, () => {
  it(`${title} (no schema holds a tally key at any depth)`, () => {
    for (const [name, schema] of Object.entries(schemas)) {
      const keys = collectSchemaKeys(schema);
      for (const k of TALLY_KEYS) {
        expect(keys.has(k), `${name} holds ${k}`).toBe(false);
      }
    }
    // Each key set is exactly the documented members.
    expect([...collectSchemaKeys(seatDoneBranch)].sort()).toEqual(['requestId', 'status']);
    expect([...collectSchemaKeys(SeatResponse)].sort()).toEqual(
      ['ballotCount', 'castCount', 'deadlineAt', 'requestId', 'seat', 'status'].sort(),
    );
    expect([...collectSchemaKeys(SeatProgressResponse)].sort()).toEqual(
      [...collectSchemaKeys(SeatResponse)].sort(),
    );
  });

  it(`${title} (BallotRecordedResponse has only requestId and recorded: true, and no reveal)`, () => {
    expect(Object.keys(BallotRecordedResponse.shape).sort()).toEqual(['recorded', 'requestId']);
    const keys = collectSchemaKeys(BallotRecordedResponse);
    expect([...keys].sort()).toEqual(['recorded', 'requestId']);
    expect(keys.has('reveal')).toBe(false);
    expect(BallotRecordedResponse.safeParse({ requestId: 'r', recorded: false }).success).toBe(false);
  });

  it(`${title} (a tally key sent as extra input is refused, and a clean body never carries one)`, () => {
    fc.assert(
      fc.property(
        idArb,
        seatArb,
        fc.array(fc.tuple(tallyKeyArb, tallyValueArb), { minLength: 1, maxLength: 8 }),
        (requestId, seat, extras) => {
          const extra = Object.fromEntries(extras);
          const cases: [string, { safeParse: (v: unknown) => { success: boolean; data?: unknown } }, object, object][] = [
            ['seat-done', seatDoneBranch, { requestId, status: 'seat-done' }, { requestId, status: 'seat-done', ...extra }],
            ['ballot', BallotRecordedResponse, { requestId, recorded: true }, { requestId, recorded: true, ...extra }],
            ['seat', SeatResponse, { requestId, seat }, { requestId, seat: { ...seat, ...extra }, ...extra }],
            ['progress', SeatProgressResponse, { requestId, seat }, { requestId, seat: { ...seat, ...extra }, ...extra }],
          ];
          for (const [name, schema, clean, dirty] of cases) {
            expect(schema.safeParse(dirty).success, `${name} accepted an extra key`).toBe(false);
            const r = schema.safeParse(clean);
            expect(r.success, name).toBe(true);
            const out = JSON.stringify(r.data);
            for (const k of TALLY_KEYS) {
              expect(out.includes(`"${k}":`), `${name} output holds ${k}`).toBe(false);
            }
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (the BallotRecordedResponse output does not depend on choice)`, () => {
    fc.assert(
      fc.property(idArb, choiceArb, choiceArb, (requestId, a, b) => {
        // A choice field is refused outright, so the body cannot vary with it.
        expect(BallotRecordedResponse.safeParse({ requestId, recorded: true, choice: a }).success).toBe(false);
        expect(BallotRecordedResponse.safeParse({ requestId, recorded: true, choice: b }).success).toBe(false);
        const ra = BallotRecordedResponse.safeParse({ requestId, recorded: true });
        expect(ra.success).toBe(true);
        expect(ra.data).toEqual({ requestId, recorded: true });
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
