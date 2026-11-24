import { describe, expect, it } from 'vitest';
import { ENGINE_ERROR_CODES, engineError, parseRatingVerdict, validatePlan, type EngineErrorCode } from '@poppy/engine/browser';
import { PROBLEMS, ProblemBaseSchema, problemSchema } from '../src/index.js';
import {
  ENGINE_ERROR_ROWS,
  SELECTOR_ABSENT,
  SELECTOR_ANY,
  SELECTOR_UNLISTED,
  VERDICT_ROUTE_IDS,
  toProblem,
  type ToProblemContext,
} from '../src/errors/to-problem.js';

const ctx: ToProblemContext = { requestId: 'req-1' };
const err = (code: EngineErrorCode, details: Record<string, unknown>) => engineError(code, 'msg', details);

interface Case {
  code: EngineErrorCode;
  details: Record<string, unknown>;
  ctx?: ToProblemContext;
  problem: keyof typeof PROBLEMS;
  extra?: Record<string, unknown>;
}

const conflictCase = (code: 'SeatError' | 'ConflictError', reason: string): Case => ({
  code,
  details: { field: 'x', reason },
  problem: 'conflict-round-state',
  extra: { engineCode: code, reason },
});

const CASES: Case[] = [
  { code: 'PlanError', details: { check: 'positive-integer', field: 'seats' }, ctx: { ...ctx, planSource: 'request' }, problem: 'validation-error', extra: { errors: [{ detail: 'The value is not valid.', pointer: '/seats' }] } },
  { code: 'PlanError', details: { check: 'positive-integer', field: 'seats' }, ctx: { ...ctx, planSource: 'stored' }, problem: 'internal-error' },
  { code: 'PlanError', details: {}, problem: 'internal-error' },
  { code: 'ValidationError', details: { field: 'state', reason: 'state-not-frozen' }, problem: 'internal-error' },
  { code: 'ValidationError', details: { reason: 'state-not-frozen' }, problem: 'internal-error' },
  ...[
    ['choice', 'missing'],
    ['choice', 'unknown'],
    ['ballotToken', 'missing'],
    ['ballotToken', 'invalid'],
    ['pairId', 'missing'],
    ['pairId', 'invalid'],
  ].map(([f, r]): Case => ({
    code: 'ValidationError',
    details: { field: f, reason: r },
    problem: 'validation-error',
    extra: { errors: [{ detail: 'The value is not valid.', pointer: `/${f}` }] },
  })),
  // Server-owned fields and unlisted pairs are never the client's fault.
  ...[
    ['seatDeadline', 'invalid'],
    ['seatDeadline', 'missing'],
    ['studyIdentity', 'invalid'],
    ['roundDeadline', 'invalid'],
    ['now', 'invalid'],
    ['pairId', 'new-engine-reason'],
    ['pairId', 'mismatch'],
    ['choice', 'invalid'],
    ['ballotToken', 'not-recorded'],
    ['seatId', 'invalid'],
    ['taskId', 'invalid'],
  ].map(([f, r]): Case => ({ code: 'ValidationError', details: { field: f, reason: r }, problem: 'internal-error' })),
  { code: 'ValidationError', details: { field: 'pairId' }, problem: 'internal-error' },
  { code: 'ValidationError', details: { reason: 'invalid' }, problem: 'internal-error' },
  { code: 'SeatError', details: { field: 'seat', reason: 'seat-not-found' }, problem: 'not-found' },
  ...[
    'no-seat-available',
    'seat-not-assigned',
    'seat-not-open',
    'seat-not-closed',
    'workflow-cap-reached',
    'task-already-shown',
    'not-in-seat-schedule',
    'round-complete',
    'round-closed',
    'identity-already-seated',
  ].map((r) => conflictCase('SeatError', r)),
  ...['seat-not-released', 'already-replaced', 'seat-id-taken', 'something-new'].map(
    (r): Case => ({ code: 'SeatError', details: { reason: r }, problem: 'internal-error' }),
  ),
  conflictCase('ConflictError', 'token-recorded-with-different-choice'),
  conflictCase('ConflictError', 'token-recorded-with-different-record'),
  { code: 'ConflictError', details: { reason: 'other' }, problem: 'internal-error' },
  ...['seat-not-found', 'round-complete', 'round-closed', 'reason-not-in-frozen-list', 'other'].map(
    (r): Case => ({ code: 'ExclusionError', details: { reason: r }, problem: 'internal-error' }),
  ),
  ...(['open', 'closed'] as const).flatMap((status): Case[] => [
    ...VERDICT_ROUTE_IDS.map((routeId): Case => ({ code: 'VerdictGateError', details: { status }, ctx: { ...ctx, routeId }, problem: 'not-found' })),
    { code: 'VerdictGateError', details: { status }, ctx: { ...ctx, routeId: 'get /v1/arenas' }, problem: 'internal-error' },
    { code: 'VerdictGateError', details: { status }, problem: 'internal-error' },
  ]),
  { code: 'VerdictGateError', details: { status: 'complete' }, ctx: { ...ctx, routeId: 'get /v1/verdicts' }, problem: 'internal-error' },
  ...['sealed-bodies-missing', 'sealed-bodies-mismatch', 'redaction-incomplete'].map(
    (r): Case => ({ code: 'HeldOutError', details: { reason: r }, problem: 'internal-error' }),
  ),
  { code: 'HeldOutError', details: { reason: 'task-set-not-retired' }, problem: 'not-found' },
  { code: 'HeldOutError', details: { reason: 'task-not-in-set' }, problem: 'not-found' },
  // The rating errors are internal-error whatever the field and reason, with or without a context.
  ...[
    ['seed', 'not-a-non-empty-string'],
    ['attemptNumber', 'not-1-or-2'],
    ['record', 'extra-field'],
    ['countPerTaskWorkflow', 'count-mismatch'],
    ['hash', 'threw'],
    ['field', 'a-reason-no-row-lists'],
  ].map(([f, r]): Case => ({ code: 'RatingInputError', details: { field: f, reason: r }, problem: 'internal-error' })),
  { code: 'RatingInputError', details: {}, problem: 'internal-error' },
  { code: 'RatingInputError', details: { field: 'seed', reason: 'not-a-non-empty-string' }, ctx: { ...ctx, routeId: 'get /v1/verdicts', planSource: 'request' }, problem: 'internal-error' },
  { code: 'SeedCommitmentError', details: { field: 'seed', reason: 'commitment-mismatch' }, problem: 'internal-error' },
  { code: 'SeedCommitmentError', details: { field: 'seed', reason: 'commitment-mismatch' }, ctx: { ...ctx, routeId: 'get /v1/rounds/{roundId}/verdict' }, problem: 'internal-error' },
  { code: 'SeedCommitmentError', details: {}, problem: 'internal-error' },
];

describe('toProblem with real engine failures', () => {
  it('maps the real requestSeat failure with a NaN seat deadline to internal-error (the deadline is server-built)', async () => {
    const { emptyRoundState, requestSeat } = await import('@poppy/engine');
    const state = emptyRoundState(1_000_000);
    if (!state.ok) throw new Error('expected a state');
    const r = requestSeat(state.value, 'identity-1', 1, Number.NaN);
    if (r.ok) throw new Error('expected a ValidationError');
    expect(r.error.code).toBe('ValidationError');
    expect(r.error.details).toMatchObject({ field: 'seatDeadline', reason: 'invalid' });
    const p = toProblem(r.error, ctx);
    expect(p.name).toBe('internal-error');
    expect(p.status).toBe(500);
    expect(p.body['errors']).toBeUndefined();
    // seatDeadline/invalid is not a listed row, so its field and reason are not logged.
    expect(p.log).toEqual({ code: 'ValidationError', selector: SELECTOR_UNLISTED });
  });

  it('logs SELECTOR_UNLISTED, not the JSON key, for a real parseRatingVerdict failure on malformed bytes', () => {
    const r = parseRatingVerdict(new TextEncoder().encode('{"INVITE-EXAMPLE-123":0}'));
    if (r.ok) throw new Error('expected a ValidationError');
    expect(r.error.code).toBe('ValidationError');
    expect(r.error.details).toMatchObject({ field: 'INVITE-EXAMPLE-123' });
    const p = toProblem(r.error, ctx);
    expect(p.name).toBe('internal-error');
    expect(p.status).toBe(500);
    expect(p.log).toEqual({ code: 'ValidationError', selector: SELECTOR_UNLISTED });
    expect(JSON.stringify(p)).not.toContain('INVITE-EXAMPLE-123');
  });

  it('maps a real requestSeat failure with a missing seat deadline and a bad identity to internal-error', async () => {
    const { emptyRoundState, requestSeat } = await import('@poppy/engine');
    const state = emptyRoundState(1_000_000);
    if (!state.ok) throw new Error('expected a state');
    const missing = requestSeat(state.value, 'identity-1', 1, undefined as unknown as number);
    const identity = requestSeat(state.value, '', 1, 5);
    for (const r of [missing, identity]) {
      if (r.ok) throw new Error('expected a ValidationError');
      expect(toProblem(r.error, ctx).name).toBe('internal-error');
    }
  });
});

describe('toProblem table', () => {
  it.each(CASES.map((c, i) => [`${i}: ${c.code} ${JSON.stringify(c.details)} -> ${c.problem}`, c] as const))(
    '%s',
    (_label, c) => {
      const r = toProblem(err(c.code, c.details), c.ctx ?? ctx);
      const entry = PROBLEMS[c.problem];
      expect(r.name).toBe(c.problem);
      expect(r.body.type).toBe(entry.type);
      expect(r.body.status).toBe(entry.status);
      expect(r.body.instance).toBe('urn:request:req-1');
      expect(r.body.requestId).toBe('req-1');
      expect(problemSchema(c.problem).safeParse(r.body).success).toBe(true);
      expect(ProblemBaseSchema.safeParse(r.body).success).toBe(true);
      for (const [k, v] of Object.entries(c.extra ?? {})) expect(r.body[k]).toEqual(v);
    },
  );

  it('maps the two not-retired HeldOutError reasons to the same body', () => {
    const a = toProblem(err('HeldOutError', { reason: 'task-set-not-retired' }), ctx);
    const b = toProblem(err('HeldOutError', { reason: 'task-not-in-set' }), ctx);
    expect(a.body).toEqual(b.body);
  });

  it('maps a real validatePlan failure from a request body', () => {
    const r = validatePlan({ seats: 0 });
    if (r.ok) throw new Error('expected a PlanError');
    const p = toProblem(r.error, { ...ctx, planSource: 'request' });
    expect(p.name).toBe('validation-error');
    expect(p.body.errors).toEqual([{ detail: 'The value is not valid.', pointer: '/seats' }]);
  });
});

describe('toProblem safety', () => {
  it('never copies message or details values', () => {
    const r = toProblem(engineError('SeatError', 'SENTINEL-MESSAGE', { reason: 'round-closed', round: 'SENTINEL-ROUND', field: 'SENTINEL-FIELD' }), ctx);
    expect(JSON.stringify(r)).not.toContain('SENTINEL');
  });

  it('gives internal-error without throwing for unknown, absent, non-string and unlisted input', () => {
    const inputs: unknown[] = [
      { code: 'NopeError', message: 'm', details: { reason: 'x' } },
      { code: 5, details: {} },
      null,
      undefined,
      'text',
      { code: 'SeatError', details: null },
      { code: 'SeatError', details: { reason: 42 } },
      { code: 'SeatError', details: { reason: 'not-listed' } },
      { code: 'VerdictGateError', details: { status: 7 } },
      { get code(): string { throw new Error('boom'); } },
    ];
    for (const e of inputs) {
      const r = toProblem(e, ctx);
      expect(r.name).toBe('internal-error');
    }
  });

  it('returns the log fields and marks an absent selector', () => {
    expect(toProblem(err('SeatError', { reason: 'seat-not-open' }), ctx).log).toEqual({ code: 'SeatError', selector: 'seat-not-open' });
    expect(toProblem(err('SeatError', {}), ctx).log).toEqual({ code: 'SeatError', selector: 'absent' });
    expect(toProblem(err('SeatError', { reason: 'has spaces and data' }), ctx).log.selector).toBe('unlisted');
    expect(toProblem({ code: 'Zzz' }, ctx).log).toEqual({ code: 'unknown', selector: 'absent' });
  });

  it('logs SELECTOR_UNLISTED for an unlisted reason on any code, even a code-like one', () => {
    // Code-like reasons used to be logged as given. Now only a row's own selector is logged.
    for (const [code, details] of [
      ['SeatError', { reason: 'INVITE-EXAMPLE-123' }],
      ['ConflictError', { reason: 'not-a-listed-reason' }],
      ['ExclusionError', { reason: 'other' }],
      ['HeldOutError', { reason: 'unlisted-reason' }],
      ['VerdictGateError', { status: 'complete' }],
      ['ValidationError', { field: 'choice', reason: 'INVITE-EXAMPLE-123' }],
      ['ValidationError', { field: 'seatId', reason: 'missing' }],
    ] as const) {
      const p = toProblem(err(code, details), ctx);
      expect(p.name, code).toBe('internal-error');
      expect(p.log, `${code} ${JSON.stringify(details)}`).toEqual({ code, selector: SELECTOR_UNLISTED });
    }
    expect(toProblem(err('ValidationError', { field: 'choice' }), ctx).log.selector).toBe(SELECTOR_ABSENT);
  });

  it('logs each listed row with its own selector', () => {
    for (const row of ENGINE_ERROR_ROWS) {
      if (row.selector === SELECTOR_ANY) continue;
      const details =
        row.code === 'VerdictGateError'
          ? { status: row.selector }
          : row.code === 'ValidationError'
            ? { field: row.selector.split('/')[0], reason: row.selector.split('/')[1] }
            : { reason: row.selector };
      const p = toProblem(err(row.code, details), { ...ctx, routeId: 'get /v1/verdicts' });
      expect(p.log, `${row.code} ${row.selector}`).toEqual({ code: row.code, selector: row.selector });
    }
  });

  it('returns equal results on repeat calls', () => {
    const e = err('ConflictError', { reason: 'token-recorded-with-different-choice' });
    expect(toProblem(e, ctx)).toEqual(toProblem(e, ctx));
  });
});

describe('toProblem registry', () => {
  it('has a row for every engine error code', () => {
    const missing = ENGINE_ERROR_CODES.filter((c) => !ENGINE_ERROR_ROWS.some((r) => r.code === c));
    expect(missing, `engine codes with no row: ${missing.join(', ')}`).toEqual([]);
  });

  it('has one row per (code, selector) pair and each pair is exercised by a case', () => {
    const keys = ENGINE_ERROR_ROWS.map((r) => `${r.code}/${r.selector}`);
    expect(new Set(keys).size, 'duplicate row').toBe(keys.length);
    const covered = new Set(
      CASES.flatMap((c) => {
        const d = c.details;
        return [
          c.code === 'PlanError' || c.code === 'RatingInputError' || c.code === 'SeedCommitmentError' ? '*' : undefined,
          c.code === 'ValidationError' ? undefined : d.reason,
          d.status,
          c.code === 'ValidationError' && typeof d.field === 'string' && typeof d.reason === 'string'
            ? `${d.field}/${d.reason}`
            : undefined,
        ]
          .filter((s): s is string => typeof s === 'string')
          .map((s) => `${c.code}/${s}`);
      }),
    );
    const uncovered = keys.filter((k) => !covered.has(k));
    expect(uncovered, `rows with no table case: ${uncovered.join(', ')}`).toEqual([]);
  });
});
