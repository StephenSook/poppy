import type { AttemptEntry, RatingInput, RatingRecord, RatingResult } from '@poppy/engine'; // types only: the server entry is never loaded at runtime
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import type { RatingResultSchema } from '../src/engine-aligned.js';
import type { VerdictResponse } from '../src/routes/public.js';

/** Strict identity: true only when A and B are the same type, readonly and optional included. */
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;

/** Removes `readonly` at every depth, arrays and tuples included. Nothing else changes. */
type DeepMutable<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends readonly unknown[]
    ? { -readonly [K in keyof T]: DeepMutable<T[K]> }
    : T extends object
      ? { -readonly [K in keyof T]: DeepMutable<T[K]> }
      : T;

/** Merges an intersection into one object type, so the strict identity check does not see the `&`. */
type Simplify<T> = { [K in keyof T]: T[K] };

/** Compiles only when the type argument is `true`. */
function assertTrue<_T extends true>(): void {}
/** Compiles only when the type argument is `false`. */
function assertFalse<_T extends false>(): void {}

type Recompute = z.infer<typeof VerdictResponse>['recompute'];
type RecordItem = Recompute['records'][number];
type AttemptItem = Recompute['attempts'][number];

describe('rating schemas equal the rating engine types', () => {
  it('records, attempts and RatingResultSchema equal the engine types, ignoring only readonly', () => {
    assertTrue<Equal<RecordItem, DeepMutable<RatingRecord>>>();
    // The contract narrows attemptNumber to 1 or 2, which the engine refuses at runtime with not-1-or-2.
    assertTrue<Equal<AttemptItem, Simplify<DeepMutable<Omit<AttemptEntry, 'attemptNumber'>> & { attemptNumber: 1 | 2 }>>>();
    assertTrue<AttemptItem extends DeepMutable<AttemptEntry> ? true : false>();
    assertTrue<Equal<z.infer<typeof RatingResultSchema>, RatingResult>>();
    expect(true).toBe(true);
  });

  it('z.infer of recompute is assignable to Omit<RatingInput, hash>', () => {
    assertTrue<Recompute extends Omit<RatingInput, 'hash'> ? true : false>();
    expect(true).toBe(true);
  });

  it('DeepMutable is not vacuous: a changed field type is not equal', () => {
    type Wrong = { taskId: string; workflowId: number; result: RatingResult };
    assertFalse<Equal<Wrong, DeepMutable<RatingRecord>>>();
    expect(true).toBe(true);
  });
});
