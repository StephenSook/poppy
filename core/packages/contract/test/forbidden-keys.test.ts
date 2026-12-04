import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  KEY_EXCEPTIONS,
  checkSchemaKeys,
  collectSchemaKeys,
  declaredPathMatches,
  findForbiddenKeys,
} from '../src/guards/forbidden-keys.js';
import { PairViewSchema } from '../src/engine-aligned.js';

describe('collectSchemaKeys', () => {
  it('collects keys through objects, arrays, unions and intersections', () => {
    const schema = z.object({
      a: z.array(z.object({ b: z.string() })),
      u: z.union([z.object({ c: z.string() }), z.object({ d: z.string() })]),
      i: z.intersection(z.object({ e: z.string() }), z.object({ f: z.string() })),
    });
    expect([...collectSchemaKeys(schema)].sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'i', 'u']);
  });

  it('follows $ref and $defs for shared schemas', () => {
    const shared = z.object({ inner: z.string() }).meta({ id: 'SharedInner' });
    const schema = z.object({ x: shared, y: shared });
    expect(collectSchemaKeys(schema)).toEqual(new Set(['x', 'y', 'inner']));
  });
});

describe('checkSchemaKeys', () => {
  it('passes the PairView schema without flagging leftOutput or rightOutput', () => {
    expect(checkSchemaKeys(PairViewSchema, 'PairView')).toEqual({
      ok: true,
      offending: [],
      missingAllowlist: false,
    });
  });

  it('names the path of a leak at depth in objects, arrays and union branches', () => {
    const schema = z.object({
      requestId: z.string(),
      pair: z.object({ pairId: z.string(), workflowId: z.string() }),
      list: z.array(z.object({ baselineFlag: z.boolean() })),
      u: z.union([z.object({ ok: z.string() }), z.object({ modelName: z.string() })]),
    });
    const report = checkSchemaKeys(schema, 'NextPairResponse');
    expect(report.ok).toBe(false);
    expect(report.offending).toEqual(
      expect.arrayContaining(['pair.workflowId', 'list[].baselineFlag', 'u.modelName']),
    );
  });

  it('forbids seatId, taskId and tally keys', () => {
    for (const key of [
      'seatId',
      'taskId',
      'left',
      'right',
      'tie',
      'workflowWins',
      'baselineWins',
      'total',
      'perWorkflow',
      'perTask',
    ]) {
      const schema = z.object({ requestId: z.string(), recorded: z.boolean(), [key]: z.number() });
      const report = checkSchemaKeys(schema, 'BallotRecordedResponse');
      expect(report.ok, key).toBe(false);
      expect(report.offending, key).toContain(key);
    }
  });

  it('flags a key outside the allowlist even when no pattern matches', () => {
    const schema = z.strictObject({ requestId: z.string(), recorded: z.boolean(), extra: z.string() });
    expect(checkSchemaKeys(schema, 'BallotRecordedResponse').offending).toEqual(['extra']);
  });

  it('fails a schema id that has no allowlist entry', () => {
    const report = checkSchemaKeys(z.object({ a: z.string() }), 'NoSuchSchema');
    expect(report.ok).toBe(false);
    expect(report.missingAllowlist).toBe(true);
  });

  it('applies the workflowOutputId exception to PracticeBallotResponse only', () => {
    expect(KEY_EXCEPTIONS).toEqual({
      PracticeBallotResponse: ['reveal.workflowOutputId'],
      RevealResponse: ['ballots[].workflowOutputId'],
    });
    const practice = z.strictObject({
      requestId: z.string(),
      recorded: z.boolean(),
      reveal: z.strictObject({ workflowOutputId: z.string() }),
    });
    expect(checkSchemaKeys(practice, 'PracticeBallotResponse').ok).toBe(true);
    const other = checkSchemaKeys(practice, 'BallotRecordedResponse');
    expect(other.ok).toBe(false);
    expect(other.offending).toContain('reveal.workflowOutputId');
  });
});

describe('declaredPathMatches', () => {
  it('matches an array item path by segments, with one step per index', () => {
    expect(declaredPathMatches('items[].id', ['items', 0, 'id'])).toBe(true);
    expect(declaredPathMatches('items[].id', ['items', 7, 'id'])).toBe(true);
    expect(declaredPathMatches('grid[][].v', ['grid', 1, 2, 'v'])).toBe(true);
    expect(declaredPathMatches('[].id', [0, 'id'])).toBe(true);
    expect(declaredPathMatches('pair.pairId', ['pair', 'pairId'])).toBe(true);
  });

  it('never matches a property name that holds a dot, a bracket or the array marker', () => {
    expect(declaredPathMatches('pair.pairId', ['pair.pairId'])).toBe(false);
    expect(declaredPathMatches('items[].id', ['items[]', 'id'])).toBe(false);
    expect(declaredPathMatches('items[].id', ['items[0]', 'id'])).toBe(false);
    expect(declaredPathMatches('items[].id', ['items', '0', 'id'])).toBe(false);
    expect(declaredPathMatches('items[].id', ['items', 0, 0, 'id'])).toBe(false);
    expect(declaredPathMatches('items[].id', ['items.0.id'])).toBe(false);
  });
});

describe('findForbiddenKeys', () => {
  it('finds leaks at depth and returns paths only', () => {
    const secret = 'SENTINEL-VALUE-123';
    const body = {
      requestId: 'r',
      pair: { pairId: 'p', leftOutput: 'x', rightOutput: 'y' },
      nested: [{ ok: 1 }, { deep: { workflowId: secret, seatId: secret } }],
    };
    const paths = findForbiddenKeys(body);
    expect(paths).toEqual(['nested[1].deep.workflowId', 'nested[1].deep.seatId']);
    expect(JSON.stringify(paths)).not.toContain(secret);
  });

  it('does not flag leftOutput, rightOutput, leftOutputId or rightOutputId', () => {
    expect(
      findForbiddenKeys({ leftOutput: 'a', rightOutput: 'b', leftOutputId: 'c', rightOutputId: 'd' }),
    ).toEqual([]);
  });

  it('allows workflowOutputId only under PracticeBallotResponse', () => {
    const body = { reveal: { workflowOutputId: 'o' } };
    expect(findForbiddenKeys(body, { schemaId: 'PracticeBallotResponse' })).toEqual([]);
    expect(findForbiddenKeys(body, { schemaId: 'BallotRecordedResponse' })).toContain(
      'reveal.workflowOutputId',
    );
    expect(findForbiddenKeys(body)).toEqual(['reveal.workflowOutputId']);
  });

  it('reports a root key named "reveal.workflowOutputId", and the real nested path still passes', () => {
    const opts = { schemaId: 'PracticeBallotResponse' };
    const good = { requestId: 'r', recorded: true, reveal: { workflowOutputId: 'o' } };
    expect(findForbiddenKeys(good, opts)).toEqual([]);
    expect(findForbiddenKeys({ requestId: 'r', recorded: true, 'reveal.workflowOutputId': 'o' }, opts)).toEqual([
      'reveal.workflowOutputId',
    ]);
    const dotted = z.strictObject({ requestId: z.string(), recorded: z.boolean(), 'reveal.workflowOutputId': z.string() });
    expect(checkSchemaKeys(dotted, 'PracticeBallotResponse').offending).toEqual(['reveal.workflowOutputId']);
    const nested = z.strictObject({
      requestId: z.string(),
      recorded: z.boolean(),
      reveal: z.strictObject({ workflowOutputId: z.string() }),
    });
    expect(checkSchemaKeys(nested, 'PracticeBallotResponse').ok).toBe(true);
  });

  it('reports workflowOutputId at a wrong path in a practice response', () => {
    const opts = { schemaId: 'PracticeBallotResponse' };
    expect(
      findForbiddenKeys({ requestId: 'r', recorded: true, workflowOutputId: 'o' }, opts),
    ).toEqual(['workflowOutputId']);
    expect(
      findForbiddenKeys({ requestId: 'r', recorded: true, reveal: { workflowOutputId: 'o', inner: { workflowOutputId: 'o' } } }, opts),
    ).toEqual(['reveal.inner', 'reveal.inner.workflowOutputId']);
    const rootSchema = z.strictObject({ requestId: z.string(), recorded: z.boolean(), workflowOutputId: z.string() });
    expect(checkSchemaKeys(rootSchema, 'PracticeBallotResponse').offending).toEqual(['workflowOutputId']);
  });

  it('enforces the allowlist when the schema id has one', () => {
    expect(
      findForbiddenKeys({ requestId: 'r', recorded: true, surprise: 1 }, { schemaId: 'BallotRecordedResponse' }),
    ).toEqual(['surprise']);
  });
});
