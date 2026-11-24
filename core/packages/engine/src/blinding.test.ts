import { randomUUID } from 'node:crypto';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  buildPairView,
  parsePairView,
  serializePairView,
  type IdSource,
  type PairOutputs,
  type PairView,
} from './index.js';

// Distinctive values built at run time, so a leak cannot match by accident.
const WORKFLOW_ID = `wf-${randomUUID()}`;
const TASK_ID = `tk-${randomUUID()}`;

const outputs: PairOutputs = {
  left: 'baseline',
  right: 'workflow',
  leftOutput: 'Alpha text',
  rightOutput: 'Beta text',
  workflowId: WORKFLOW_ID,
  taskId: TASK_ID,
};

function stub(...ids: unknown[]): IdSource {
  let i = 0;
  return () => ids[i++] as string;
}

function built(ids: IdSource = stub('a', 'b', 'c')) {
  const r = buildPairView(outputs, ids);
  if (!r.ok) throw new Error('expected ok');
  return r.value;
}

describe('buildPairView', () => {
  it('builds the view and the mapping from a snapshot taken before the id source runs', () => {
    const input: PairOutputs = { ...outputs };
    const ids = ['a', 'b', 'c'];
    let calls = 0;
    const mutating: IdSource = () => {
      Object.assign(input, {
        left: 'workflow',
        right: 'baseline',
        leftOutput: `leak ${WORKFLOW_ID}`,
        rightOutput: `leak ${TASK_ID}`,
        workflowId: 'wf-changed',
        taskId: 'tk-changed',
      });
      return ids[calls++] as string;
    };
    const r = buildPairView(input, mutating);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(calls).toBe(3);
    expect(r.value.view).toEqual({
      pairId: 'a',
      leftOutputId: 'b',
      rightOutputId: 'c',
      leftOutput: 'Alpha text',
      rightOutput: 'Beta text',
    });
    expect(r.value.mapping).toEqual({
      pairId: 'a',
      left: 'baseline',
      right: 'workflow',
      workflowId: WORKFLOW_ID,
      taskId: TASK_ID,
    });
  });
  it('draws pairId, leftOutputId, rightOutputId from the id source in call order', () => {
    const { view } = built();
    expect(view).toEqual({
      pairId: 'a',
      leftOutputId: 'b',
      rightOutputId: 'c',
      leftOutput: 'Alpha text',
      rightOutput: 'Beta text',
    });
  });

  it('shares the pairId and keeps the input arms in the mapping', () => {
    const { view, mapping } = built();
    expect(mapping).toEqual({
      pairId: view.pairId,
      left: 'baseline',
      right: 'workflow',
      workflowId: WORKFLOW_ID,
      taskId: TASK_ID,
    });
  });

  it('keeps workflowId and taskId out of the view and its serialized form', () => {
    const { view } = built();
    const text = serializePairView(view);
    expect(text).not.toContain(WORKFLOW_ID);
    expect(text).not.toContain(TASK_ID);
    for (const v of Object.values(view)) {
      expect(v).not.toBe(WORKFLOW_ID);
      expect(v).not.toBe(TASK_ID);
      expect(v).not.toContain(WORKFLOW_ID);
      expect(v).not.toContain(TASK_ID);
    }
    expect(JSON.stringify(view)).not.toContain(WORKFLOW_ID);
    expect(JSON.stringify(view)).not.toContain(TASK_ID);
  });

  it('holds workflowId and taskId in the mapping beside pairId, left and right', () => {
    const { mapping } = built();
    expect(Object.keys(mapping).sort()).toEqual(['left', 'pairId', 'right', 'taskId', 'workflowId']);
    expect(mapping.workflowId).toBe(WORKFLOW_ID);
    expect(mapping.taskId).toBe(TASK_ID);
  });

  it('rejects an empty workflowId and an empty taskId, naming the field', () => {
    const noWorkflow = buildPairView({ ...outputs, workflowId: '' }, stub('a', 'b', 'c'));
    expect(noWorkflow).toMatchObject({
      ok: false,
      error: {
        code: 'ValidationError',
        details: { field: 'workflowId', reason: 'not-a-non-empty-string' },
      },
    });
    const noTask = buildPairView({ ...outputs, taskId: '' }, stub('a', 'b', 'c'));
    expect(noTask).toMatchObject({
      ok: false,
      error: { code: 'ValidationError', details: { field: 'taskId', reason: 'not-a-non-empty-string' } },
    });
    const nonString = buildPairView({ ...outputs, taskId: 7 as unknown as string }, stub('a', 'b', 'c'));
    expect(nonString.ok).toBe(false);
  });

  it('gives the view exactly five keys and the serialized form the same five', () => {
    const { view } = built();
    const keys = ['leftOutput', 'leftOutputId', 'pairId', 'rightOutput', 'rightOutputId'];
    expect(Object.keys(view).sort()).toEqual(keys);
    expect(Object.keys(JSON.parse(serializePairView(view)) as object).sort()).toEqual(keys);
  });

  it('holds no Arm value in any view value', () => {
    const { view } = built();
    for (const v of Object.values(view)) {
      expect(v).not.toBe('workflow');
      expect(v).not.toBe('baseline');
    }
    expect(serializePairView(view)).not.toMatch(/workflow|baseline/);
  });

  it('returns the issued ids and does not change the input set', () => {
    const before = new Set(['x']);
    const r = buildPairView(outputs, stub('a', 'b', 'c'), before);
    expect(r.ok && [...r.value.issuedIds].sort()).toEqual(['a', 'b', 'c', 'x']);
    expect([...before]).toEqual(['x']);
  });

  it('rejects a repeat within one call', () => {
    const r = buildPairView(outputs, stub('a', 'b', 'a'));
    expect(r).toMatchObject({
      ok: false,
      error: { code: 'ValidationError', details: { field: 'rightOutputId', reason: 'repeated-in-pair' } },
    });
  });

  it('rejects an id already issued in the round', () => {
    const r = buildPairView(outputs, stub('a', 'b', 'c'), new Set(['b']));
    expect(r).toMatchObject({
      ok: false,
      error: { code: 'ValidationError', details: { field: 'leftOutputId', reason: 'already-issued' } },
    });
  });

  it('does not retry the id source after a collision', () => {
    let calls = 0;
    const source: IdSource = () => {
      calls++;
      return 'same';
    };
    expect(buildPairView(outputs, source).ok).toBe(false);
    expect(calls).toBe(2);
  });

  it('rejects an empty id and a non-string id', () => {
    expect(buildPairView(outputs, stub('', 'b', 'c'))).toMatchObject({
      ok: false,
      error: { details: { field: 'pairId', reason: 'not-a-non-empty-string' } },
    });
    expect(buildPairView(outputs, stub('a', 42, 'c'))).toMatchObject({
      ok: false,
      error: { details: { field: 'leftOutputId', reason: 'not-a-non-empty-string' } },
    });
  });

  it('keeps the id value out of a collision error', () => {
    const r = buildPairView(outputs, stub('secret-id-1', 'b', 'secret-id-1'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(JSON.stringify(r.error)).not.toContain('secret-id-1');
    const r2 = buildPairView(outputs, stub('secret-id-2', 'b', 'c'), new Set(['secret-id-2']));
    if (!r2.ok) expect(JSON.stringify(r2.error)).not.toContain('secret-id-2');
    expect(r2.ok).toBe(false);
  });

  it('rejects two equal arms and a non-string output', () => {
    expect(buildPairView({ ...outputs, right: 'baseline' }, stub('a', 'b', 'c')).ok).toBe(false);
    expect(
      buildPairView({ ...outputs, leftOutput: 1 as unknown as string }, stub('a', 'b', 'c')).ok,
    ).toBe(false);
  });

  it('accepts no generator or seed argument', () => {
    // Never called: these lines exist only to be typechecked.
    const typeOnly = () => {
      // @ts-expect-error a third argument must be a set of issued ids, not a generator
      buildPairView(outputs, stub('a', 'b', 'c'), { nextInt: () => 0 });
      // @ts-expect-error no fourth argument exists
      buildPairView(outputs, stub('a', 'b', 'c'), new Set<string>(), 42);
    };
    expect(typeof typeOnly).toBe('function');
    expectTypeOf(buildPairView).parameters.toEqualTypeOf<
      [PairOutputs, IdSource, ReadonlySet<string>?]
    >();
  });
});

describe('serializePairView and parsePairView', () => {
  const view: PairView = {
    pairId: 'p',
    leftOutputId: 'l',
    rightOutputId: 'r',
    leftOutput: 'one "quoted"\nline',
    rightOutput: 'two',
  };

  it('writes keys in a fixed order', () => {
    expect(Object.keys(JSON.parse(serializePairView(view)) as object)).toEqual([
      'pairId',
      'leftOutputId',
      'rightOutputId',
      'leftOutput',
      'rightOutput',
    ]);
  });

  it('round-trips', () => {
    expect(parsePairView(serializePairView(view))).toEqual({ ok: true, value: view });
  });

  it('rejects invalid JSON without echoing the input', () => {
    const r = parsePairView('{not json SECRET-TEXT');
    expect(r).toMatchObject({ ok: false, error: { code: 'ValidationError' } });
    if (!r.ok) expect(JSON.stringify(r.error)).not.toContain('SECRET-TEXT');
  });

  it('rejects a non-object', () => {
    for (const t of ['null', '[]', '"x"', '3']) {
      expect(parsePairView(t)).toMatchObject({ ok: false, error: { code: 'ValidationError' } });
    }
  });

  it('rejects an extra field such as arm or side', () => {
    for (const extra of ['arm', 'side', '__proto__']) {
      const text = serializePairView(view).replace('}', `,${JSON.stringify(extra)}:"x"}`);
      expect(parsePairView(text)).toMatchObject({
        ok: false,
        error: { details: { reason: 'extra-field' } },
      });
    }
  });

  it('rejects a missing field', () => {
    const { rightOutput: _omit, ...rest } = view;
    expect(parsePairView(JSON.stringify(rest))).toMatchObject({
      ok: false,
      error: { details: { field: 'rightOutput', reason: 'missing-field' } },
    });
  });

  it('rejects an empty id in each of the three id fields, naming the field only', () => {
    const secret = `SECRET-${randomUUID()}`;
    for (const field of ['pairId', 'leftOutputId', 'rightOutputId'] as const) {
      const text = JSON.stringify({ ...view, leftOutput: secret, [field]: '' });
      const r = parsePairView(text);
      expect(r).toMatchObject({
        ok: false,
        error: { code: 'ValidationError', details: { field, reason: 'empty-id' } },
      });
      if (!r.ok) {
        const shown = r.error.message + JSON.stringify(r.error.details);
        expect(shown).not.toContain(secret);
        expect(shown).not.toContain(text);
        for (const v of [view.pairId, view.leftOutputId, view.rightOutputId]) {
          expect(shown).not.toContain(`"${v}"`);
        }
        expect(r.error.details).toEqual({ field, reason: 'empty-id' });
      }
    }
  });

  it('still parses a view with empty leftOutput and rightOutput', () => {
    const empty: PairView = { ...view, leftOutput: '', rightOutput: '' };
    expect(parsePairView(serializePairView(empty))).toEqual({ ok: true, value: empty });
  });

  it('rejects a field of the wrong type', () => {
    expect(parsePairView(JSON.stringify({ ...view, pairId: 5 }))).toMatchObject({
      ok: false,
      error: { details: { field: 'pairId', reason: 'wrong-type' } },
    });
  });
});
