import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PROBLEMS } from '../problems.js';
import { buildOpenApiDocument } from '../scripts/generate-openapi.js';
import { VERDICT_ROUTE_IDS } from '../src/errors/to-problem.js';
import {
  ArenaListResponse,
  EXPORT_FILE_NAMES,
  ExportParams,
  PUBLIC_VERDICT_ROUTE_IDS,
  RoundCardResponse,
  StatusResponse,
  VerdictResponse,
  getExportFile,
  getOpenApiDocument,
  getVerdicts,
  getHealth,
  publicRoutes,
} from '../src/routes/public.js';

const hash = 'a'.repeat(64);
const plan = {
  workflowsPerArena: 2,
  tasksPerWorkflow: 3,
  countedBallotsPerTaskPerWorkflow: 4,
  seats: 5,
  ballotsPerSeat: 6,
  tasksPerWorkflowPerSeat: 1,
};
const card = {
  requestId: 'r1',
  roundId: 'round-1',
  arenaId: 'arena-1',
  plan,
  deadlineAt: '2030-01-01T00:00:00Z',
  envelopeHash: hash,
  taskSetHash: hash,
  seedCommitment: hash,
  state: 'open',
  seeded: false,
};
const verdict = {
  requestId: 'r1',
  roundId: 'round-1',
  arenaId: 'arena-1',
  roundStatus: 'complete',
  ratingVerdictText: '{}',
  recompute: {
    plan,
    workflowIds: ['w1'],
    taskIds: ['t1'],
    records: [{ taskId: 't1', workflowId: 'w1', result: 'tie' }],
    attempts: [{ workflowId: 'w1', attemptNumber: 1 }],
    resampleCount: 10,
    seed: 's',
    seedCommitment: hash,
  },
};

describe('route set', () => {
  it('declares ten routes, all GET under /v1, and not P5 or P12', () => {
    expect(publicRoutes).toHaveLength(10);
    for (const r of publicRoutes) {
      expect(r.method).toBe('get');
      expect(r.path.startsWith('/v1/')).toBe(true);
    }
    const paths = publicRoutes.map((r) => r.path);
    expect(paths).not.toContain('/v1/docs');
    expect(paths.some((p) => p.includes('commitments'))).toBe(false);
    expect(new Set(paths).size).toBe(10);
  });

  it('keeps the verdict route ids in step with VERDICT_ROUTE_IDS', () => {
    expect([...PUBLIC_VERDICT_ROUTE_IDS].sort()).toEqual([...VERDICT_ROUTE_IDS].sort());
    for (const id of VERDICT_ROUTE_IDS) {
      expect(PROBLEMS['not-found'].routes).toContain(id);
    }
  });

  it('records each route with the problems it lists', () => {
    expect(PROBLEMS['dependency-unavailable'].routes).toContain('get /v1/health/db');
    expect(PROBLEMS['internal-error'].routes).toContain('get /v1/health');
  });

  it('declares the required X-Request-Id header on the non-JSON routes P4 and P11', () => {
    for (const r of [getOpenApiDocument, getExportFile]) {
      const headers = r.responses[200]?.headers;
      expect(headers).toBeDefined();
      expect(
        (headers as { safeParse: (v: unknown) => { success: boolean } }).safeParse({}).success,
      ).toBe(false);
    }
  });

  it('refuses an unknown query parameter', () => {
    const q = getHealth.request?.query as unknown as { safeParse: (v: unknown) => { success: boolean } };
    expect(q.safeParse({}).success).toBe(true);
    expect(q.safeParse({ extra: '1' }).success).toBe(false);
    const vq = getVerdicts.request?.query as unknown as { safeParse: (v: unknown) => { success: boolean } };
    expect(vq.safeParse({ limit: '5' }).success).toBe(true);
    expect(vq.safeParse({ limit: '5', extra: '1' }).success).toBe(false);
  });
});

describe('P11 export file response in the published document', () => {
  type Media = Record<string, { schema: { $ref?: string; type?: string } }>;
  const doc = buildOpenApiDocument() as {
    components: { schemas: Record<string, unknown> };
    paths: Record<string, Record<string, { responses: Record<string, { content?: Media }> }>>;
  };
  const content = doc.paths['/v1/exports/{releaseId}/{fileName}']?.['get']?.responses['200']?.content ?? {};

  const validatorFor = (schema: unknown): ((v: unknown) => boolean) => {
    const text = JSON.stringify({ ...(schema as object), $defs: doc.components.schemas }).replaceAll(
      '#/components/schemas/',
      '#/$defs/',
    );
    const compiled = z.fromJSONSchema(JSON.parse(text) as Parameters<typeof z.fromJSONSchema>[0]);
    return (value: unknown): boolean => compiled.safeParse(value).success;
  };

  it('declares text/csv and application/json, and no string schema for the JSON file', () => {
    expect(Object.keys(content).sort()).toEqual(['application/json', 'text/csv']);
    expect(content['application/json']?.schema.type).not.toBe('string');
    expect(JSON.stringify(content['application/json'])).not.toContain('"type":"string"');
    expect(content['text/csv']?.schema.type).toBe('string');
  });

  it('accepts a manifest-shaped JSON object and refuses a quoted string or an array', () => {
    const valid = validatorFor(content['application/json']?.schema);
    // Synthetic fixture. The real members belong to the export spec.
    expect(valid({ releaseId: 'r1', files: [{ fileName: 'rounds.csv' }] })).toBe(true);
    expect(valid({})).toBe(true);
    expect(valid('{"releaseId":"r1"}')).toBe(false);
    expect(valid([])).toBe(false);
    expect(valid(null)).toBe(false);
  });
});

describe('export params', () => {
  it('has the seven allowlisted names', () => {
    expect(EXPORT_FILE_NAMES).toHaveLength(7);
  });
  it('accepts every allowlisted name and refuses one outside it', () => {
    for (const fileName of EXPORT_FILE_NAMES) {
      expect(ExportParams.safeParse({ releaseId: 'r-1.0', fileName }).success).toBe(true);
    }
    expect(ExportParams.safeParse({ releaseId: 'r1', fileName: 'secrets.csv' }).success).toBe(false);
  });
  it('refuses a releaseId with a path separator or a dot-dot', () => {
    for (const releaseId of ['a/b', 'a\\b', '..', '.', '']) {
      expect(ExportParams.safeParse({ releaseId, fileName: 'rounds.csv' }).success).toBe(false);
    }
  });
  it('refuses an unknown param', () => {
    expect(ExportParams.safeParse({ releaseId: 'r1', fileName: 'rounds.csv', x: 1 }).success).toBe(false);
  });
});

describe('VerdictResponse', () => {
  it('accepts a complete verdict', () => {
    expect(VerdictResponse.safeParse(verdict).success).toBe(true);
  });
  it('refuses a roundStatus other than complete', () => {
    for (const roundStatus of ['open', 'closed']) {
      expect(VerdictResponse.safeParse({ ...verdict, roundStatus }).success).toBe(false);
    }
  });
});

describe('StatusResponse', () => {
  const base = {
    requestId: 'r1',
    modelBudget: { usedUsd: null, capUsd: 50, evidence: 'budget ledger' },
    runsCompleted: { count: null, evidence: 'runs table' },
    lastBatchAt: { at: null, evidence: 'batches table' },
  };
  it('accepts null for a number with no data', () => {
    expect(StatusResponse.safeParse(base).success).toBe(true);
  });
  it('requires an evidence string on every row', () => {
    expect(
      StatusResponse.safeParse({ ...base, runsCompleted: { count: null, evidence: '' } }).success,
    ).toBe(false);
    expect(StatusResponse.safeParse({ ...base, lastBatchAt: { at: null } }).success).toBe(false);
  });
});

describe('seeded flag and seed commitment', () => {
  it('requires seeded on arena items', () => {
    const item = { arenaId: 'a', arenaKind: 'k', name: 'n', summary: '', currentRoundId: null };
    expect(ArenaListResponse.safeParse({ requestId: 'r', arenas: [{ ...item, seeded: true }] }).success).toBe(true);
    expect(ArenaListResponse.safeParse({ requestId: 'r', arenas: [item] }).success).toBe(false);
  });
  it('requires arenaKind on arena items and refuses an empty one', () => {
    const item = { arenaId: 'a', arenaKind: 'kind-a', name: 'n', summary: '', currentRoundId: null, seeded: false };
    expect(ArenaListResponse.safeParse({ requestId: 'r', arenas: [item] }).success).toBe(true);
    const { arenaKind: _kind, ...without } = item;
    expect(ArenaListResponse.safeParse({ requestId: 'r', arenas: [without] }).success).toBe(false);
    expect(ArenaListResponse.safeParse({ requestId: 'r', arenas: [{ ...item, arenaKind: '' }] }).success).toBe(false);
  });
  it('requires seeded on the round card', () => {
    expect(RoundCardResponse.safeParse(card).success).toBe(true);
    const { seeded: _seeded, ...without } = card;
    expect(RoundCardResponse.safeParse(without).success).toBe(false);
  });
  it('carries seedCommitment and declares no seed on the round card', () => {
    const shape = Object.keys(RoundCardResponse.shape);
    expect(shape).toContain('seedCommitment');
    expect(shape).not.toContain('seed');
  });
});
