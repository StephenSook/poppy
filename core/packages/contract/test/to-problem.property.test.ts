import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { ENGINE_ERROR_CODES, engineError, type EngineErrorCode } from '@poppy/engine/browser';
import { PROBLEMS } from '../src/index.js';
import {
  CLIENT_VALIDATION_PAIRS,
  ENGINE_ERROR_ROWS,
  SELECTOR_ANY,
  SELECTOR_UNLISTED,
  VERDICT_ROUTE_IDS,
  toProblem,
  type EngineErrorRow,
  type ToProblemContext,
} from '../src/errors/to-problem.js';

const NUM_RUNS = 200;
const REGISTERED_TYPES: ReadonlySet<string> = new Set(Object.values(PROBLEMS).map((p) => p.type));

/** Synthetic sentinel text. It must never appear in a returned body. */
const sentinel = fc.stringMatching(/^[A-Za-z0-9]{4,24}$/).map((s) => `SENTINEL-${s}`);
const requestIdArb = fc.stringMatching(/^[a-z0-9-]{1,32}$/);
const planSourceArb = fc.constantFrom('request' as const, 'stored' as const, undefined);
const routeIdArb = fc.constantFrom(...VERDICT_ROUTE_IDS, 'get /v1/arenas', undefined);

const ctxArb: fc.Arbitrary<ToProblemContext> = fc
  .record({ requestId: requestIdArb, routeId: routeIdArb, planSource: planSourceArb })
  .map(({ requestId, routeId, planSource }) => ({
    requestId,
    ...(routeId !== undefined ? { routeId } : {}),
    ...(planSource !== undefined ? { planSource } : {}),
  }));

/** Extra detail keys (never a selector key) whose values are sentinels. */
const extraDetails = fc.dictionary(fc.stringMatching(/^x_[a-z]{1,8}$/), sentinel, { maxKeys: 5 });

/** Details that select exactly this row, plus extra sentinel-holding keys. */
function detailsFor(row: EngineErrorRow, extra: Record<string, string>, planField: string): Record<string, unknown> {
  if (row.code === 'PlanError') return { ...extra, check: planField, field: planField };
  if (row.code === 'RatingInputError' || row.code === 'SeedCommitmentError') {
    return { ...extra, field: planField, reason: planField };
  }
  if (row.code === 'VerdictGateError') return { ...extra, status: row.selector };
  if (row.code === 'ValidationError') {
    const [field, reason] = row.selector.split('/');
    return { ...extra, field, reason };
  }
  return { ...extra, reason: row.selector };
}

function expectRegistered(r: ReturnType<typeof toProblem>): void {
  expect(Object.keys(PROBLEMS)).toContain(r.name);
  expect(REGISTERED_TYPES.has(r.body.type)).toBe(true);
  expect(r.body.type).toBe(PROBLEMS[r.name].type);
  expect(r.body.status).toBe(PROBLEMS[r.name].status);
  expect(r.status).toBe(r.body.status);
}

describe('toProblem properties', () => {
  it('Feature: api-contract, Property 12: every row maps to a registered type and leaks no sentinel', () => {
    // **Validates: Requirements 8.1, 8.2, 8.3, 8.5**
    fc.assert(
      fc.property(
        fc.constantFrom(...ENGINE_ERROR_ROWS),
        extraDetails,
        sentinel,
        sentinel,
        ctxArb,
        (row, extra, message, planField, ctx) => {
          const r = toProblem(engineError(row.code, message, detailsFor(row, extra, planField)), ctx);
          expectRegistered(r);
          const text = JSON.stringify(r.body);
          expect(text).not.toContain('SENTINEL');
          expect(r.body.requestId).toBe(ctx.requestId);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: api-contract, Property 12: a selector not in the table maps to internal-error', () => {
    // **Validates: Requirements 8.3, 8.5**
    const codes = ENGINE_ERROR_CODES.filter((c) => c !== 'PlanError');
    fc.assert(
      fc.property(
        fc.constantFrom(...codes),
        sentinel,
        extraDetails,
        sentinel,
        ctxArb,
        (code: EngineErrorCode, unlisted, extra, message, ctx) => {
          const listed = ENGINE_ERROR_ROWS.filter((r) => r.code === code).map((r) => r.selector);
          fc.pre(!listed.includes(unlisted) && !listed.includes(SELECTOR_ANY));
          const key = code === 'VerdictGateError' ? 'status' : 'reason';
          const r = toProblem(engineError(code, message, { ...extra, [key]: unlisted, ...(code === 'ValidationError' ? { field: unlisted } : {}) }), ctx);
          expect(r.name).toBe('internal-error');
          expectRegistered(r);
          expect(JSON.stringify(r.body)).not.toContain('SENTINEL');
          // The log holds only fixed selectors, never the unlisted text as given.
          expect(r.log).toEqual({ code, selector: SELECTOR_UNLISTED });
          expect(JSON.stringify(r.log)).not.toContain('SENTINEL');
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: api-contract, Property 12: a ValidationError maps to 422 only for a listed client (field, reason) pair', () => {
    // **Validates: Requirements 8.3, 8.5**
    const listed = new Set(CLIENT_VALIDATION_PAIRS.map(([f, r]) => `${f}/${r}`));
    const fields = ['choice', 'ballotToken', 'pairId', 'seatDeadline', 'studyIdentity', 'now', 'roundDeadline', 'seatId', 'taskId', 'workflowId', 'evidenceClass', 'state', 'mapping', 'seed'];
    const reasons = ['missing', 'invalid', 'unknown', 'mismatch', 'not-recorded', 'state-not-frozen', 'new-engine-reason'];
    fc.assert(
      fc.property(
        fc.constantFrom(...fields),
        fc.oneof(fc.constantFrom(...reasons), sentinel),
        ctxArb,
        (field, reason, ctx) => {
          const r = toProblem(engineError('ValidationError', 'm', { field, reason }), ctx);
          const isListed = listed.has(`${field}/${reason}`);
          expect(r.name).toBe(isListed ? 'validation-error' : 'internal-error');
          if (isListed) expect(r.body.errors).toEqual([{ detail: 'The value is not valid.', pointer: `/${field}` }]);
          expect(JSON.stringify(r.body)).not.toContain('SENTINEL');
          const pair = `${field}/${reason}`;
          const hasRow = ENGINE_ERROR_ROWS.some((row) => row.code === 'ValidationError' && row.selector === pair);
          expect(r.log.selector).toBe(hasRow ? pair : SELECTOR_UNLISTED);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: api-contract, Property 12: an unknown code or any other input gives internal-error and never throws', () => {
    // **Validates: Requirements 8.3, 8.5**
    const known: ReadonlySet<string> = new Set(ENGINE_ERROR_CODES);
    fc.assert(
      fc.property(
        fc.string().filter((s) => !known.has(s)),
        sentinel,
        extraDetails,
        ctxArb,
        (code, message, details, ctx) => {
          const r = toProblem({ code, message, details }, ctx);
          expect(r.name).toBe('internal-error');
          expect(JSON.stringify(r.body)).not.toContain('SENTINEL');
        },
      ),
      { numRuns: NUM_RUNS },
    );
    fc.assert(
      fc.property(fc.anything(), ctxArb, (value, ctx) => {
        const r = toProblem(value, ctx);
        expectRegistered(r);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: api-contract, Property 12: the result is the same on repeat calls', () => {
    // **Validates: Requirements 8.4**
    fc.assert(
      fc.property(fc.constantFrom(...ENGINE_ERROR_ROWS), extraDetails, sentinel, sentinel, ctxArb, (row, extra, message, planField, ctx) => {
        const e = engineError(row.code, message, detailsFor(row, extra, planField));
        expect(toProblem(e, ctx)).toEqual(toProblem(e, ctx));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: api-contract, Property 12: the two rating codes map to internal-error whatever the details and context', () => {
    // **Validates: Requirements 8.1, 8.2, 8.3, 8.5, 8.10**
    fc.assert(
      fc.property(
        fc.constantFrom('RatingInputError' as const, 'SeedCommitmentError' as const),
        fc.oneof(fc.constant(undefined), sentinel),
        fc.oneof(fc.constant(undefined), sentinel),
        extraDetails,
        sentinel,
        ctxArb,
        (code, field, reason, extra, message, ctx) => {
          const r = toProblem(engineError(code, message, { ...extra, ...(field !== undefined ? { field } : {}), ...(reason !== undefined ? { reason } : {}) }), ctx);
          expect(r.name).toBe('internal-error');
          expect(r.status).toBe(500);
          expectRegistered(r);
          expect(JSON.stringify(r.body)).not.toContain('SENTINEL');
          expect(r.log).toEqual({ code, selector: SELECTOR_ANY });
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: api-contract, Property 12: every engine code has a mapping row', () => {
    // **Validates: Requirements 8.1**
    const missing = ENGINE_ERROR_CODES.filter((c) => !ENGINE_ERROR_ROWS.some((r) => r.code === c));
    expect(missing, `engine codes with no row: ${missing.join(', ')}`).toEqual([]);
  });
});
