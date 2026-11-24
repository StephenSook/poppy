import type {
  EngineErrorCode,
  EvidenceClass,
  PairView,
  RoundPlan,
  RoundStatus,
  SeatStatus,
  TaskCommitment,
  VoterBallotSubmission,
  Choice,
} from '@poppy/engine'; // types only: the server entry is never loaded at runtime
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import type {
  ChoiceSchema,
  EngineErrorCodeSchema,
  EvidenceClassSchema,
  PairViewSchema,
  RoundPlanSchema,
  RoundStatusSchema,
  SeatStatusSchema,
  TaskCommitmentSchema,
  VoterBallotSubmissionSchema,
} from '../src/engine-aligned.js';

/** Strict identity: true only when A and B are the same type, readonly and optional included. */
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;

/** Compiles only when the type argument is `true`. */
function assertTrue<_T extends true>(): void {}

describe('engine-aligned types equal the engine types', () => {
  it('z.infer equals the engine type for each aligned schema', () => {
    assertTrue<Equal<z.infer<typeof PairViewSchema>, PairView>>();
    assertTrue<Equal<z.infer<typeof VoterBallotSubmissionSchema>, VoterBallotSubmission>>();
    assertTrue<Equal<z.infer<typeof RoundPlanSchema>, RoundPlan>>();
    assertTrue<Equal<z.infer<typeof ChoiceSchema>, Choice>>();
    assertTrue<Equal<z.infer<typeof EvidenceClassSchema>, EvidenceClass>>();
    assertTrue<Equal<z.infer<typeof RoundStatusSchema>, RoundStatus>>();
    assertTrue<Equal<z.infer<typeof EngineErrorCodeSchema>, EngineErrorCode>>();
    assertTrue<Equal<z.infer<typeof TaskCommitmentSchema>, TaskCommitment>>();
    assertTrue<Equal<z.infer<typeof SeatStatusSchema>, SeatStatus>>();
    expect(true).toBe(true);
  });

  it('the Equal helper can fail: a differing type is reported false', () => {
    type Inferred = z.infer<typeof PairViewSchema>;
    // @ts-expect-error a type with a missing key is not equal
    assertTrue<Equal<Inferred, Omit<PairView, 'rightOutput'>>>();
    // @ts-expect-error a type with an extra key is not equal
    assertTrue<Equal<Inferred, PairView & { extra: string }>>();
    // @ts-expect-error a readonly-only difference is not equal
    assertTrue<Equal<Inferred, Readonly<PairView>>>();
    // @ts-expect-error an optional-only difference is not equal
    assertTrue<Equal<Inferred, Partial<PairView>>>();
    // @ts-expect-error a narrower union is not equal
    assertTrue<Equal<z.infer<typeof ChoiceSchema>, 'left' | 'right'>>();
    // One-way assignability is not equality: the helper must say false for it.
    const oneWay: Equal<{ a: string }, { a: string; b?: number }> = false;
    expect(oneWay).toBe(false);
  });
});
