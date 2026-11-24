import { describe, expect, it } from 'vitest';
import { createGenerator } from './random.js';
import { buildPracticePair, isRetired, redactForCreator, REDACTED_TEXT } from './heldout.js';
import type { HashFn, TaskSet } from './heldout.js';

// A small non-cryptographic test hash. The engine takes the hash function as an argument.
const hash: HashFn = (text) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `t${h.toString(16)}`;
};

// Clearly synthetic text.
const BODY_A = 'SYNTHETIC-BODY alpha lorem placeholder one';
const BODY_B = 'SYNTHETIC-BODY beta lorem placeholder two';

function makeSet(id: string, marker: 'valid' | 'none'): TaskSet {
  const base: TaskSet = {
    id,
    commitments: [
      { taskId: 'task-a', commitment: hash(BODY_A) },
      { taskId: 'task-b', commitment: hash(BODY_B) },
    ],
    sealedBodies: [BODY_A, BODY_B],
  };
  if (marker === 'none') return base;
  return {
    ...base,
    retirement: {
      taskSetId: id,
      revealed: [
        { taskId: 'task-a', body: BODY_A },
        { taskId: 'task-b', body: BODY_B },
      ],
    },
  };
}

const ids = (): (() => string) => {
  let n = 0;
  return () => `id-${n++}`;
};

describe('isRetired', () => {
  it('accepts a valid marker', () => {
    expect(isRetired(makeSet('set-1', 'valid'), hash)).toBe(true);
  });

  it('rejects a set with no marker', () => {
    expect(isRetired(makeSet('set-1', 'none'), hash)).toBe(false);
  });

  it('rejects a marker for another set', () => {
    const s = makeSet('set-1', 'valid');
    expect(isRetired({ ...s, retirement: { ...s.retirement!, taskSetId: 'set-2' } }, hash)).toBe(false);
  });

  it('rejects a body whose hash does not match its commitment', () => {
    const s = makeSet('set-1', 'valid');
    const bad: TaskSet = {
      ...s,
      retirement: {
        taskSetId: 'set-1',
        revealed: [
          { taskId: 'task-a', body: BODY_A },
          { taskId: 'task-b', body: BODY_B + ' changed' },
        ],
      },
    };
    expect(isRetired(bad, hash)).toBe(false);
  });

  it('rejects a marker with a missing body, an extra task or a repeated task', () => {
    const s = makeSet('set-1', 'valid');
    const rev = s.retirement!.revealed;
    expect(isRetired({ ...s, retirement: { taskSetId: 'set-1', revealed: [rev[0]!] } }, hash)).toBe(false);
    expect(
      isRetired(
        { ...s, retirement: { taskSetId: 'set-1', revealed: [...rev, { taskId: 'task-z', body: 'x' }] } },
        hash,
      ),
    ).toBe(false);
    expect(
      isRetired({ ...s, retirement: { taskSetId: 'set-1', revealed: [rev[0]!, rev[0]!] } }, hash),
    ).toBe(false);
  });

  it('rejects when the hash function throws', () => {
    expect(
      isRetired(makeSet('set-1', 'valid'), () => {
        throw new Error('boom');
      }),
    ).toBe(false);
  });
});

describe('redactForCreator', () => {
  const okValue = (r: ReturnType<typeof redactForCreator>): unknown => {
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error('expected ok');
    return r.value;
  };

  it('keeps a body of a retired set', () => {
    const out = { text: `see ${BODY_A}`, tasks: [{ taskId: 'task-a', body: BODY_A }] };
    expect(okValue(redactForCreator(makeSet('set-1', 'valid'), out, hash))).toEqual(out);
  });

  it('removes the body field of a task in a set that is not retired', () => {
    const out = okValue(
      redactForCreator(makeSet('set-1', 'none'), { tasks: [{ taskId: 'task-a', body: BODY_A, n: 1 }] }, hash),
    );
    expect(out).toEqual({ tasks: [{ taskId: 'task-a', n: 1 }] });
  });

  it('removes a held-out body quoted word for word inside an output text', () => {
    const quoted = `The workflow said: "${BODY_B}" and then more.`;
    const out = okValue(redactForCreator(makeSet('set-1', 'none'), { outputs: [quoted], [BODY_A]: 'k' }, hash));
    const json = JSON.stringify(out);
    expect(json).not.toContain('SYNTHETIC-BODY');
    expect(json).toContain(REDACTED_TEXT);
    expect(json).toContain('and then more.');
  });

  it('matches ignoring case and whitespace runs', () => {
    const out = okValue(
      redactForCreator(makeSet('set-1', 'none'), 'x ' + BODY_A.toUpperCase().replace(/ /g, '  \n ') + ' y', hash),
    );
    expect(out).toBe(`x ${REDACTED_TEXT} y`);
  });

  it('matches a final sigma and a sharp s against their capitals', () => {
    const single = (body: string): TaskSet => ({
      id: 'set-fold',
      commitments: [{ taskId: 'task-fold', commitment: hash(body) }],
      sealedBodies: [body],
    });
    expect(okValue(redactForCreator(single('ΤΕΛΟΣ'), 'Quote: τελος.', hash))).toBe(`Quote: ${REDACTED_TEXT}.`);
    expect(okValue(redactForCreator(single('STRASSE'), 'See straße here', hash))).toBe(
      `See ${REDACTED_TEXT} here`,
    );
  });

  it('matches a capital sharp s against ss and a sharp s in both directions', () => {
    const single = (body: string): TaskSet => ({
      id: 'set-fold',
      commitments: [{ taskId: 'task-fold', commitment: hash(body) }],
      sealedBodies: [body],
    });
    for (const quote of ['straße', 'STRASSE', 'strasse']) {
      expect(okValue(redactForCreator(single('STRAẞE'), `See ${quote} here`, hash))).toBe(
        `See ${REDACTED_TEXT} here`,
      );
    }
    expect(okValue(redactForCreator(single('straße'), 'See STRAẞE here', hash))).toBe(
      `See ${REDACTED_TEXT} here`,
    );
  });

  it('treats a set with an invalid marker as not retired', () => {
    const s = makeSet('set-1', 'valid');
    const invalid: TaskSet = { ...s, retirement: { ...s.retirement!, taskSetId: 'other' } };
    expect(JSON.stringify(okValue(redactForCreator(invalid, [BODY_A], hash)))).not.toContain('SYNTHETIC-BODY');
  });

  it('redacts a body of an unretired set even when a retired set is also passed', () => {
    const out = okValue(redactForCreator([makeSet('set-1', 'valid'), makeSet('set-2', 'none')], BODY_A, hash));
    expect(out).toBe(REDACTED_TEXT);
  });

  it('does not change the input and handles a cycle', () => {
    const o: Record<string, unknown> = { t: BODY_A };
    o['self'] = o;
    const out = okValue(redactForCreator(makeSet('set-1', 'none'), o, hash)) as Record<string, unknown>;
    expect(o['t']).toBe(BODY_A);
    expect(out['t']).toBe(REDACTED_TEXT);
    expect(out['self']).toBeNull();
  });

  describe('fails closed', () => {
    const base = makeSet('set-1', 'none');
    const quoting = { text: `quoted: ${BODY_A}` };
    const expectError = (r: ReturnType<typeof redactForCreator>, reason: string): void => {
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('HeldOutError');
      expect(r.error.details).toEqual({ reason });
      const text = JSON.stringify(r.error);
      for (const secret of [BODY_A, BODY_B, hash(BODY_A), hash(BODY_B), 'task-a', 'task-b', 'set-1']) {
        expect(text).not.toContain(secret);
      }
    };

    it('errors for a non-retired set with no sealedBodies', () => {
      const { sealedBodies: _omit, ...noBodies } = base;
      expectError(redactForCreator(noBodies, quoting, hash), 'sealed-bodies-missing');
      expectError(redactForCreator({ ...base, sealedBodies: [] }, quoting, hash), 'sealed-bodies-missing');
    });

    it('errors when a sealed body hashes to nothing the set commits', () => {
      const extra: TaskSet = { ...base, sealedBodies: [BODY_A, BODY_B, 'SYNTHETIC-BODY unrelated text'] };
      expectError(redactForCreator(extra, quoting, hash), 'sealed-bodies-mismatch');
      const other: TaskSet = { ...base, sealedBodies: ['SYNTHETIC-BODY other'] };
      expectError(redactForCreator(other, quoting, hash), 'sealed-bodies-mismatch');
    });

    it('errors when sealed bodies cover only some commitments', () => {
      expectError(redactForCreator({ ...base, sealedBodies: [BODY_A] }, quoting, hash), 'sealed-bodies-mismatch');
    });

    it('errors when the hash function throws', () => {
      const throwing: HashFn = () => {
        throw new Error('boom');
      };
      expectError(redactForCreator(base, quoting, throwing), 'sealed-bodies-mismatch');
    });

    it('errors when the hash function returns a non-string', () => {
      expectError(redactForCreator(base, quoting, (() => 1) as unknown as HashFn), 'sealed-bodies-mismatch');
    });

    it('errors for one bad set in a list that also holds a good set', () => {
      const { sealedBodies: _omit, ...noBodies } = base;
      expectError(redactForCreator([makeSet('set-0', 'valid'), noBodies], quoting, hash), 'sealed-bodies-missing');
    });

    it('does not require sealedBodies for a retired set', () => {
      const { sealedBodies: _omit, ...retired } = makeSet('set-1', 'valid');
      expect(redactForCreator(retired, quoting, hash).ok).toBe(true);
    });

    describe('checks the redacted result again', () => {
      // A body that the redaction text itself holds.
      const REBUILT = 'held-out task body removed';
      const rebuilding: TaskSet = {
        id: 'set-rebuild',
        commitments: [{ taskId: 'task-rebuild', commitment: hash(REBUILT) }],
        sealedBodies: [REBUILT],
      };

      it('errors with redaction-incomplete when the redaction text rebuilds a body', () => {
        expect(REDACTED_TEXT).toContain(REBUILT);
        const r = redactForCreator(rebuilding, REBUILT, hash);
        expectError(r, 'redaction-incomplete');
        expect('value' in r).toBe(false);
      });

      it('holds no body, commitment or id in the redaction-incomplete error', () => {
        const r = redactForCreator(rebuilding, { out: `see ${REBUILT}` }, hash);
        expect(r.ok).toBe(false);
        if (r.ok) return;
        expect(r.error.details).toEqual({ reason: 'redaction-incomplete' });
        const text = JSON.stringify(r.error);
        for (const secret of [REBUILT, hash(REBUILT), 'task-rebuild', 'set-rebuild']) {
          expect(text).not.toContain(secret);
        }
      });

      it('errors with redaction-incomplete when a kept number spells a body', () => {
        const body = '482913';
        const numeric: TaskSet = {
          id: 'set-num',
          commitments: [{ taskId: 'task-num', commitment: hash(body) }],
          sealedBodies: [body],
        };
        expectError(redactForCreator(numeric, { answer: 482913 }, hash), 'redaction-incomplete');
        expectError(redactForCreator(numeric, [1, [482913]], hash), 'redaction-incomplete');
        const fine = redactForCreator(numeric, { answer: 482914, ok: true }, hash);
        expect(fine.ok).toBe(true);
        if (fine.ok) expect(fine.value).toEqual({ answer: 482914, ok: true });
      });

      it('errors with redaction-incomplete when a kept boolean or null spells a body', () => {
        const make = (body: string): TaskSet => ({
          id: `set-${body}`,
          commitments: [{ taskId: `task-${body}`, commitment: hash(body) }],
          sealedBodies: [body],
        });
        expectError(redactForCreator(make('true'), { answer: true }, hash), 'redaction-incomplete');
        expectError(redactForCreator(make('false'), [false], hash), 'redaction-incomplete');
        expectError(redactForCreator(make('null'), { answer: null }, hash), 'redaction-incomplete');
        expectError(redactForCreator(make('null'), null, hash), 'redaction-incomplete');
        const fine = redactForCreator(make('true'), { answer: false, none: null }, hash);
        expect(fine.ok).toBe(true);
        if (fine.ok) expect(fine.value).toEqual({ answer: false, none: null });
      });

      it('never overwrites a field when a renamed key collides with an existing name', () => {
        const body = 'fare';
        const set: TaskSet = {
          id: 'set-keys',
          commitments: [{ taskId: 'task-keys', commitment: hash(body) }],
          sealedBodies: [body],
        };
        const input: Record<string, unknown> = {};
        input[`un a${REDACTED_TEXT}#2`] = 'v0';
        input['un afare'] = 'v1';
        input['un aﬀare'] = 'v2';
        const r = redactForCreator(set, input, hash);
        // The suffix keeps no body in any key here, so the final check passes.
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        const out = r.value as Record<string, unknown>;
        expect(Object.values(out).sort()).toEqual(['v0', 'v1', 'v2']);
        expect(Object.keys(out)).toHaveLength(3);
      });

      it('keeps an unchanged key on its own value when a generated suffix would take its name', () => {
        const body = 'fare';
        const set: TaskSet = {
          id: 'set-reserve',
          commitments: [{ taskId: 'task-reserve', commitment: hash(body) }],
          sealedBodies: [body],
        };
        const unchanged = `${REDACTED_TEXT}#1`;
        const orders: Array<Array<[string, string]>> = [
          [['fare', 'one'], ['FARE', 'two'], [unchanged, 'public']],
          [[unchanged, 'public'], ['fare', 'one'], ['FARE', 'two']],
          [['fare', 'one'], [unchanged, 'public'], ['FARE', 'two']],
        ];
        for (const order of orders) {
          const r = redactForCreator(set, Object.fromEntries(order), hash);
          expect(r.ok).toBe(true);
          if (!r.ok) return;
          const out = r.value as Record<string, unknown>;
          // The unchanged key returns its own value, and the first renamed key takes the plain name.
          expect(out[unchanged]).toBe('public');
          expect(out[REDACTED_TEXT]).toBe('one');
          expect(Object.values(out).sort()).toEqual(['one', 'public', 'two']);
          expect(Object.keys(out)).toHaveLength(3);
        }
      });

      it('still returns a normal redaction', () => {
        const r = redactForCreator(base, { text: `quoted: ${BODY_A} end`, [BODY_B]: 1 }, hash);
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(r.value).toEqual({ text: `quoted: ${REDACTED_TEXT} end`, [REDACTED_TEXT]: 1 });
      });
    });
  });
});

describe('buildPracticePair', () => {
  const request = {
    taskId: 'task-a',
    workflowId: 'wf-1',
    workflowOutput: 'workflow text',
    baselineOutput: 'baseline text',
  };
  const gen = () => {
    const g = createGenerator(7);
    if (!g.ok) throw new Error('generator');
    return g.value;
  };

  it('builds a pair for a task in a retired set', () => {
    const r = buildPracticePair(request, makeSet('set-1', 'valid'), gen(), ids(), hash);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.taskBody).toBe(BODY_A);
    expect([r.value.view.leftOutput, r.value.view.rightOutput].sort()).toEqual(['baseline text', 'workflow text']);
    expect(r.value.mapping.taskId).toBe('task-a');
  });

  it('rejects a task in a set that is not retired with a HeldOutError that holds no body, commitment or id', () => {
    for (const set of [makeSet('set-1', 'none'), { ...makeSet('set-1', 'valid'), retirement: { taskSetId: 'x', revealed: [] } }]) {
      const r = buildPracticePair(request, set, gen(), ids(), hash);
      expect(r.ok).toBe(false);
      if (r.ok) return;
      expect(r.error.code).toBe('HeldOutError');
      const text = JSON.stringify(r.error);
      for (const secret of [BODY_A, hash(BODY_A), 'task-a', 'set-1', 'wf-1']) {
        expect(text).not.toContain(secret);
      }
    }
  });

  it('rejects a task that is not in a retired set', () => {
    const r = buildPracticePair({ ...request, taskId: 'task-zzz' }, makeSet('set-1', 'valid'), gen(), ids(), hash);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('HeldOutError');
    expect(JSON.stringify(r.error)).not.toContain('task-zzz');
  });
});
