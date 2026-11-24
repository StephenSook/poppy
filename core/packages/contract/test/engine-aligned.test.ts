import { ENGINE_ERROR_CODES } from '@poppy/engine/browser';
import { describe, expect, it } from 'vitest';
import {
  EngineErrorCodeSchema,
  MAX_PAIR_OUTPUT_LENGTH,
  PairViewSchema,
  RatingResultSchema,
  SeatStatusSchema,
  TaskCommitmentSchema,
  VoterBallotSubmissionSchema,
} from '../src/engine-aligned.js';

// Synthetic values, labelled as such.
const view = {
  pairId: 'synthetic-pair',
  leftOutputId: 'synthetic-left',
  rightOutputId: 'synthetic-right',
  leftOutput: 'synthetic left text',
  rightOutput: 'synthetic right text',
};

describe('PairViewSchema', () => {
  it('accepts exactly the five keys', () => {
    expect(PairViewSchema.safeParse(view).success).toBe(true);
  });

  it('rejects a sixth key', () => {
    expect(PairViewSchema.safeParse({ ...view, extra: 'x' }).success).toBe(false);
  });

  it('rejects a missing key', () => {
    const { rightOutput: _omitted, ...rest } = view;
    expect(PairViewSchema.safeParse(rest).success).toBe(false);
  });

  it('uses the 262,144 bound', () => {
    expect(MAX_PAIR_OUTPUT_LENGTH).toBe(262144);
  });

  it('accepts a 262,144 character output', () => {
    const text = 'a'.repeat(262144);
    expect(PairViewSchema.safeParse({ ...view, leftOutput: text, rightOutput: text }).success).toBe(true);
  });

  it('rejects a 262,145 character output on either side', () => {
    const text = 'a'.repeat(262145);
    expect(PairViewSchema.safeParse({ ...view, leftOutput: text }).success).toBe(false);
    expect(PairViewSchema.safeParse({ ...view, rightOutput: text }).success).toBe(false);
  });
});

describe('VoterBallotSubmissionSchema', () => {
  const ok = { pairId: 'p', ballotToken: 't', choice: 'tie' };
  it('accepts exactly three keys', () => {
    expect(VoterBallotSubmissionSchema.safeParse(ok).success).toBe(true);
  });
  it('rejects a fourth key, a missing key and a bad choice', () => {
    expect(VoterBallotSubmissionSchema.safeParse({ ...ok, seatId: 's' }).success).toBe(false);
    expect(VoterBallotSubmissionSchema.safeParse({ pairId: 'p', choice: 'left' }).success).toBe(false);
    expect(VoterBallotSubmissionSchema.safeParse({ ...ok, choice: 'both' }).success).toBe(false);
  });
});

describe('other engine-aligned schemas', () => {
  it('EngineErrorCodeSchema has exactly the members of ENGINE_ERROR_CODES', () => {
    expect([...EngineErrorCodeSchema.options].sort()).toEqual([...ENGINE_ERROR_CODES].sort());
    expect(new Set(EngineErrorCodeSchema.options).size).toBe(ENGINE_ERROR_CODES.length);
  });

  it('SeatStatusSchema holds the four engine seat statuses', () => {
    expect([...SeatStatusSchema.options]).toEqual(['open', 'filled', 'excluded', 'released']);
  });

  it('RatingResultSchema holds workflow, baseline and tie', () => {
    expect([...RatingResultSchema.options]).toEqual(['workflow', 'baseline', 'tie']);
  });

  it('TaskCommitmentSchema needs a 64 character lowercase hex commitment', () => {
    expect(TaskCommitmentSchema.safeParse({ taskId: 't', commitment: 'a'.repeat(64) }).success).toBe(true);
    expect(TaskCommitmentSchema.safeParse({ taskId: 't', commitment: 'A'.repeat(64) }).success).toBe(false);
  });
});
