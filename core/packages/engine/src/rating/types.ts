import type { RoundPlan } from '../types.js';

/** The outcome of one comparison. Structurally equal to arena-core's ArmResult, named separately. */
export type RatingResult = 'workflow' | 'baseline' | 'tie';

export interface RatingRecord {
  readonly taskId: string;
  readonly workflowId: string;
  readonly result: RatingResult;
}

export interface AttemptEntry {
  readonly workflowId: string;
  readonly attemptNumber: number; // 1 or 2, checked in validate.ts
}

/** Same shape as heldout.ts's HashFn, defined here so rating never imports heldout.ts. */
export type RatingHashFn = (text: string) => string;

export type BoundaryFlag = 'none' | 'upper' | 'lower';

export interface WinShare {
  readonly numerator: number;
  readonly denominator: number;
  readonly flag: BoundaryFlag;
}

export interface RatingWorkflowEntry {
  readonly workflowId: string;
  readonly attemptNumber: number;
  readonly lowerPercentileBp: number;
  readonly upperPercentileBp: number;
  readonly point: WinShare;
  readonly lower: WinShare;
  readonly upper: WinShare;
  readonly listed: boolean;
}

export interface RatingVerdict {
  readonly version: 1;
  readonly percentileMethod: 'hyndman-fan-1';
  readonly plan: RoundPlan;
  readonly resampleCount: number;
  readonly seed: string;
  readonly seedCommitment: string;
  readonly workflows: readonly RatingWorkflowEntry[];
}

export interface RatingInput {
  readonly plan: RoundPlan;
  readonly workflowIds: readonly string[];
  readonly taskIds: readonly string[];
  readonly records: readonly RatingRecord[];
  readonly attempts: readonly AttemptEntry[];
  readonly resampleCount?: number;
  readonly seed: string;
  readonly seedCommitment: string;
  readonly hash: RatingHashFn;
}
