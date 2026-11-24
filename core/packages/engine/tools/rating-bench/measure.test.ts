import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validatePlan } from '../../src/index.js';
import { BENCH_PLANS, buildSyntheticInput, measure, renderTimingDoc, renderTimingJson } from './measure.js';
import type { BenchPlan, MeasurementEntry, RunnerInfo } from './measure.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// All inputs here are SYNTHETIC: made-up ids, results and seeds. No real votes, no real timings.
// The fake clock is a counter. No test asserts a wall-clock bound.

function fakeClock(step: number): { clock: () => number; calls: () => number } {
  let n = 0;
  return {
    clock: () => {
      n += 1;
      return n * step;
    },
    calls: () => n,
  };
}

describe('measure', () => {
  it('returns one entry per plan with the fake clock difference and the passed date', () => {
    const c = fakeClock(5);
    const entries = measure(c.clock, '2000-01-02');
    expect(entries.map((e) => e.plan)).toEqual(['default', 'six-workflow']);
    expect(entries.map((e) => e.elapsedMs)).toEqual([5, 5]);
    expect(entries.every((e) => e.date === '2000-01-02' && e.resampleCount === 1000)).toBe(true);
    expect(c.calls()).toBe(4);
  });

  it('uses the plans of Requirement 10 and both pass validatePlan', () => {
    expect(BENCH_PLANS.map((b) => b.plan)).toEqual([
      { workflowsPerArena: 3, tasksPerWorkflow: 20, countedBallotsPerTaskPerWorkflow: 8, seats: 40, ballotsPerSeat: 12, tasksPerWorkflowPerSeat: 4 },
      { workflowsPerArena: 6, tasksPerWorkflow: 20, countedBallotsPerTaskPerWorkflow: 8, seats: 80, ballotsPerSeat: 12, tasksPerWorkflowPerSeat: 2 },
    ]);
    for (const b of BENCH_PLANS) expect(validatePlan(b.plan).ok).toBe(true);
  });

  it('builds synthetic input with workflows x tasks x counted ballots records', () => {
    const input = buildSyntheticInput(BENCH_PLANS[1] as BenchPlan);
    expect(input.records).toHaveLength(6 * 20 * 8);
    expect(input.workflowIds.every((id) => id.startsWith('synthetic-'))).toBe(true);
  });

  it('stops with an error naming the plan and the failed check, and reads no clock', () => {
    const refused: BenchPlan = {
      name: 'refused-plan',
      plan: { ...(BENCH_PLANS[0] as BenchPlan).plan, tasksPerWorkflowPerSeat: 5 },
      resampleCount: 1000,
    };
    const c = fakeClock(1);
    expect(() => measure(c.clock, '2000-01-02', [BENCH_PLANS[0] as BenchPlan, refused])).toThrow(
      /refused-plan.*per-seat-cap/,
    );
    expect(c.calls()).toBe(0);
  });
});

describe('renderTimingDoc', () => {
  const docFile = fileURLToPath(new URL('../../../../../docs/rating-engine/verify-timing.md', import.meta.url));
  const jsonFile = fileURLToPath(new URL('../../../../../docs/rating-engine/verify-timing.json', import.meta.url));

  it('matches docs/rating-engine/verify-timing.md: the harness record when it exists, else all PLANNED', () => {
    if (!existsSync(jsonFile)) {
      expect(readFileSync(docFile, 'utf8')).toBe(renderTimingDoc([]));
      return;
    }
    const raw = readFileSync(jsonFile, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    expect(isRecord(parsed)).toBe(true);
    const body = parsed as Record<string, unknown>;
    const info = body.info as Record<string, unknown>;
    expect(isRecord(info)).toBe(true);
    expect(typeof info.engine).toBe('string');
    expect(typeof info.machine).toBe('string');
    const entries = body.entries as unknown[];
    expect(Array.isArray(entries)).toBe(true);
    const seen = new Set<string>();
    for (const item of entries) {
      expect(isRecord(item)).toBe(true);
      const e = item as Record<string, unknown>;
      const bench = BENCH_PLANS.find((b) => b.name === e.plan);
      expect(bench, `unknown plan ${String(e.plan)}`).toBeDefined();
      expect(seen.has(String(e.plan)), `duplicate plan ${String(e.plan)}`).toBe(false);
      seen.add(String(e.plan));
      expect(e.planFields).toEqual(bench?.plan);
      expect(e.resampleCount).toBe(bench?.resampleCount);
      expect(typeof e.elapsedMs === 'number' && Number.isFinite(e.elapsedMs) && e.elapsedMs >= 0).toBe(true);
      expect(typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date)).toBe(true);
    }
    const typed = { info: info as unknown as RunnerInfo, entries: entries as MeasurementEntry[] };
    expect(raw).toBe(renderTimingJson(typed.entries, typed.info));
    expect(readFileSync(docFile, 'utf8')).toBe(renderTimingDoc(typed.entries, typed.info));
  });

  it('labels the target and states no time for PLANNED rows', () => {
    const text = renderTimingDoc([]);
    expect(text).toContain('Target: under 2 seconds on a laptop.');
    expect(text.match(/PLANNED \| - \| - \| - \| - \|/g)).toHaveLength(2);
    expect(text).not.toContain('MEASURED');
  });

  it('states the recorded values for a measured plan only', () => {
    const entries = measure(fakeClock(7).clock, '2000-01-02').slice(0, 1);
    const text = renderTimingDoc(entries, { engine: 'fake engine', machine: 'fake machine' });
    expect(text).toContain('| MEASURED | 7 | fake engine | fake machine | 2000-01-02 |');
    expect(text.match(/PLANNED/g)).toHaveLength(2); // one in the intro, one row
  });
});

describe('engine source reads no clock', () => {
  const root = fileURLToPath(new URL('../../src', import.meta.url));
  function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? sources(join(dir, d.name)) : d.name.endsWith('.ts') && !d.name.endsWith('.test.ts') && !d.name.includes('.fixtures.') ? [join(dir, d.name)] : [],
    );
  }
  it('has no performance, Date.now or new Date in non-test sources', () => {
    const files = sources(root);
    expect(files.length).toBeGreaterThan(0);
    for (const f of [...files, fileURLToPath(new URL('./measure.ts', import.meta.url))]) {
      const text = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(text, f).not.toMatch(/\bperformance\b|Date\.now|new Date\b|hrtime/);
    }
  });
});
