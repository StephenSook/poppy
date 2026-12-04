// Verdict_Screen harness. Every response body is parsed with the contract's generated Zod schemas
// before it is served. The stub sits at fetch, so the screen runs through the real client, hooks
// and mutator. The values are synthetic test data, not real votes, users or results.
//
// The engine's own RatingVerdict arbitrary lives in a test file (serialize.property.test.ts) and is
// not exported from any package entry, so verdictArb below is an equivalent generator built from
// the engine's public types and the same writer rules.
import {
  GetV1RoundsRoundIdVerdict200Response,
  GetV1Verdicts200Response,
  configureApiClient,
} from '@poppy/api-client';
import {
  GATE_PERCENTILES_BP,
  recomputeRatingVerdict,
  serializeRatingVerdict,
  type RatingInput,
  type RatingVerdict,
  type RatingWorkflowEntry,
  type WinShare,
} from '@poppy/engine/browser';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { createElement } from 'react';
import { vi } from 'vitest';
import { VerdictScreen, type VerdictScreenProps } from '../../src/index.ts';
import { TEST_BASE_URL } from './problems.ts';

/** Generous wait for every async assertion, so slow machines do not flake. */
export const WAIT = { timeout: 10_000 } as const;

// ---- Verdict generator (equivalent to the engine's test arbitrary) -----------------------------

const idArb = fc
  .array(fc.constantFrom('a', 'Z', '7', ' ', '"', '\\', '\n', '\t', '\u00e9', '?', '{', ':'), {
    minLength: 1,
    maxLength: 12,
  })
  .map((cs) => cs.join(''));

function shareOf(numerator: number, denominator: number): WinShare {
  return {
    numerator,
    denominator,
    flag: numerator === 0 ? 'lower' : numerator === denominator ? 'upper' : 'none',
  };
}

export const verdictArb: fc.Arbitrary<RatingVerdict> = fc
  .record({
    w: fc.integer({ min: 1, max: 4 }),
    tpp: fc.integer({ min: 1, max: 3 }),
    k: fc.integer({ min: 1, max: 3 }),
    b: fc.integer({ min: 1, max: 4 }),
  })
  .chain((p) => {
    const t = p.w * p.tpp * p.k;
    const d = 2 * p.b * t;
    const entryFor = (workflowId: string): fc.Arbitrary<RatingWorkflowEntry> =>
      fc
        .record({
          attempt: fc.constantFrom(1 as const, 2 as const),
          point: fc.integer({ min: 0, max: d }),
          bounds: fc.tuple(fc.integer({ min: 0, max: d }), fc.integer({ min: 0, max: d })),
        })
        .map(({ attempt, point, bounds }) => {
          const lo = Math.min(...bounds);
          const hi = Math.max(...bounds);
          const gate = GATE_PERCENTILES_BP[attempt];
          const lower = shareOf(lo, d);
          return {
            workflowId,
            attemptNumber: attempt,
            lowerPercentileBp: gate.lower,
            upperPercentileBp: gate.upper,
            point: shareOf(point, d),
            lower,
            upper: shareOf(hi, d),
            listed: 2 * lower.numerator > lower.denominator,
          };
        });
    return fc
      .record({
        ids: fc.uniqueArray(idArb, { minLength: p.w, maxLength: p.w }),
        resampleCount: fc.integer({ min: 1, max: 1000 }),
        seed: idArb,
        seedCommitment: idArb,
      })
      .chain(({ ids, resampleCount, seed, seedCommitment }) => {
        const sorted = [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        return fc.tuple(...sorted.map(entryFor)).map(
          (workflows): RatingVerdict => ({
            version: 1,
            percentileMethod: 'hyndman-fan-1',
            plan: {
              workflowsPerArena: p.w,
              tasksPerWorkflow: t,
              countedBallotsPerTaskPerWorkflow: p.b,
              seats: p.w * p.k * p.b,
              ballotsPerSeat: p.w * p.tpp,
              tasksPerWorkflowPerSeat: p.tpp,
            },
            resampleCount,
            seed,
            seedCommitment,
            workflows,
          }),
        );
      });
  });

// ---- Response bodies, parsed with the contract's schemas --------------------------------------

export const FIXTURE_ROUND_ID = 'round-verdict-1';
const FIXTURE_COMMITMENT = 'a'.repeat(64);

/** A GET /v1/rounds/{roundId}/verdict body whose ratingVerdictText is the engine's own serialization. */
export function verdictBody(verdict: RatingVerdict, roundId = FIXTURE_ROUND_ID): unknown {
  return GetV1RoundsRoundIdVerdict200Response.parse({
    arenaId: 'arena-verdict-1',
    ratingVerdictText: new TextDecoder().decode(serializeRatingVerdict(verdict)),
    recompute: {
      attempts: verdict.workflows.map((w) => ({
        workflowId: w.workflowId,
        attemptNumber: w.attemptNumber === 2 ? 2 : 1,
      })),
      plan: verdict.plan,
      records: [],
      resampleCount: verdict.resampleCount,
      seed: 'seed-0',
      seedCommitment: FIXTURE_COMMITMENT,
      taskIds: ['task-0'],
      workflowIds: verdict.workflows.map((w) => w.workflowId),
    },
    requestId: 'req-verdict-0001',
    roundId,
    roundStatus: 'complete',
  });
}

/**
 * A GET verdict body whose recompute block is real input to the engine and whose
 * ratingVerdictText is the engine's own recompute output for that input, so a browser recompute
 * gives the same bytes. The commitment is computed with Node's SHA-256, independent of the
 * screen's hash. The results are synthetic test data, not real votes. `tamper` changes the text
 * after it was produced, to make a real mismatch.
 */
export function realRecomputeBody(
  options: { readonly tamper?: (text: string) => string; readonly roundId?: string } = {},
): unknown {
  const seed = 'seed-real-recompute-1';
  const plan = {
    workflowsPerArena: 2,
    tasksPerWorkflow: 4,
    countedBallotsPerTaskPerWorkflow: 1,
    seats: 2,
    ballotsPerSeat: 4,
    tasksPerWorkflowPerSeat: 2,
  };
  const workflowIds = ['wf-a', 'wf-b'];
  const taskIds = ['t-1', 't-2', 't-3', 't-4'];
  const results = ['workflow', 'workflow', 'baseline', 'workflow', 'tie', 'workflow', 'baseline', 'workflow'] as const;
  const records = workflowIds.flatMap((workflowId, w) =>
    taskIds.map((taskId, t) => ({ taskId, workflowId, result: results[w * taskIds.length + t] ?? 'tie' })),
  );
  const input: RatingInput = {
    plan,
    workflowIds,
    taskIds,
    records,
    attempts: workflowIds.map((workflowId) => ({ workflowId, attemptNumber: 1 })),
    resampleCount: 50,
    seed,
    seedCommitment: createHash('sha256').update(seed, 'utf8').digest('hex'),
    hash: (s) => createHash('sha256').update(s, 'utf8').digest('hex'),
  };
  const out = recomputeRatingVerdict(input);
  if (!out.ok) throw new Error('fixture recompute failed');
  const text = new TextDecoder().decode(out.value);
  return GetV1RoundsRoundIdVerdict200Response.parse({
    arenaId: 'arena-verdict-1',
    ratingVerdictText: options.tamper === undefined ? text : options.tamper(text),
    recompute: {
      attempts: input.attempts,
      plan,
      records,
      resampleCount: 50,
      seed,
      seedCommitment: input.seedCommitment,
      taskIds,
      workflowIds,
    },
    requestId: 'req-verdict-real-0001',
    roundId: options.roundId ?? FIXTURE_ROUND_ID,
    roundStatus: 'complete',
  });
}

export function listBody(
  items: readonly { arenaId: string; roundId: string }[],
  nextCursor: string | null,
): unknown {
  return GetV1Verdicts200Response.parse({ items, nextCursor, requestId: 'req-verdicts-0001' });
}

export interface Reply {
  readonly status: number;
  readonly body: string;
  readonly contentType?: string;
}

export function jsonReply(body: unknown, status = 200): Reply {
  return { status, body: JSON.stringify(body) };
}

export function problemReply(body: unknown, status: number): Reply {
  return { status, body: JSON.stringify(body), contentType: 'application/problem+json' };
}

/** Stubs fetch. `handler` receives the request URL and answers it. Returns the stub for call checks. */
export function stubVerdictFetch(handler: (url: URL) => Reply) {
  configureApiClient(TEST_BASE_URL);
  const stub = vi.fn((input: unknown) => {
    const href = input instanceof Request ? input.url : String(input);
    const reply = handler(new URL(href));
    return Promise.resolve(
      new Response(reply.body, {
        status: reply.status,
        headers: { 'content-type': reply.contentType ?? 'application/json' },
      }),
    );
  });
  vi.stubGlobal('fetch', stub);
  return stub;
}

/** Renders VerdictScreen at its list or detail route inside a router with both routes. */
export function renderVerdict(entry: string, props: Pick<VerdictScreenProps, 'isNotComplete'> = {}) {
  const root = createRootRoute();
  const list = createRoute({
    getParentRoute: () => root,
    path: '/verdicts',
    component: () => createElement(VerdictScreen, { ...props }),
  });
  const detail = createRoute({
    getParentRoute: () => root,
    path: '/verdicts/$roundId',
    component: () => createElement(VerdictScreen, { ...props, roundId: detail.useParams().roundId }),
  });
  const router = createRouter({
    routeTree: root.addChildren([list, detail]),
    history: createMemoryHistory({ initialEntries: [entry] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router })));
}
