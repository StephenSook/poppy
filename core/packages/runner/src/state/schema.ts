import { z } from 'zod';

/**
 * Schema of the State_File. Every object is strict, so a task body, an API key or a database
 * URL cannot be stored by adding a field. Intermediate replies live here and in memory only.
 */

const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.number().int().nonnegative();

export const tokenUsageSchema = z.strictObject({
  inputTokens: count,
  outputTokens: count,
  cacheWriteTokens: count,
  cacheReadTokens: count,
});

/** How an attempt was sent, and so at which rate it is priced. */
export const attemptModeSchema = z.enum(['batch', 'direct']);
export type AttemptMode = z.infer<typeof attemptModeSchema>;

/** The recorded result of one Step of one Run_Request. */
export const stepResultSchema = z.strictObject({
  stepIndex: count,
  /** The mode the Step was sent in. Priced from this, never from a flag given later. */
  mode: attemptModeSchema,
  outcome: z.enum(['ok', 'refused', 'failed']),
  failReason: z.enum(['errored', 'expired', 'canceled']).optional(),
  /** Absent when the Step produced no text. */
  reply: z.string().optional(),
  usage: tokenUsageSchema,
  elapsedSeconds: z.number().finite().nonnegative(),
});

export const runRequestStateSchema = z.strictObject({
  runId: z.uuid(),
  reservationId: z.uuid(),
  /** `tasks.commitment` of the task this run uses. A resume matches on it, never on position. */
  taskCommitment: hex64,
  /** `workflow_versions.harness_ref` of the workflow this run uses. */
  harnessRef: hex64,
  stepCount: z.number().int().positive(),
  steps: z.array(stepResultSchema),
  /**
   * Set before a direct send and cleared when its result is recorded. A value left in a file
   * means the send may have been accepted and billed with no answer seen: needs reconciliation.
   */
  pendingDirectStep: count.optional(),
});

/**
 * One Step_Batch per Step index. `createStarted` is written before the create call, so a record
 * with no `batchId` means the id was lost and the create must not be repeated.
 * `needsReconciliation` is set when the create ended with no answer, so it may have been accepted.
 */
export const batchRecordSchema = z.strictObject({
  stepIndex: count,
  createStarted: z.literal(true),
  batchId: z.string().min(1).optional(),
  needsReconciliation: z.literal(true).optional(),
});

export const stateFileSchema = z
  .strictObject({
    version: z.literal(1),
    manifestHash: hex64,
    envelopeHash: hex64,
    runRequests: z.array(runRequestStateSchema),
    batches: z.array(batchRecordSchema),
  })
  .superRefine((state, ctx) => {
    const runIds = new Set<string>();
    const reservationIds = new Set<string>();
    const identities = new Set<string>();
    state.runRequests.forEach((request, r) => {
      if (runIds.has(request.runId)) {
        ctx.addIssue({ code: 'custom', path: ['runRequests', r, 'runId'], message: 'duplicate run id' });
      }
      runIds.add(request.runId);
      if (reservationIds.has(request.reservationId)) {
        ctx.addIssue({ code: 'custom', path: ['runRequests', r, 'reservationId'], message: 'duplicate reservation id' });
      }
      reservationIds.add(request.reservationId);
      const identity = `${request.taskCommitment}/${request.harnessRef}`;
      if (identities.has(identity)) {
        ctx.addIssue({ code: 'custom', path: ['runRequests', r, 'harnessRef'], message: 'duplicate task and workflow identity' });
      }
      identities.add(identity);
      request.steps.forEach((step, s) => {
        if (step.stepIndex !== s || step.stepIndex >= request.stepCount) {
          ctx.addIssue({ code: 'custom', path: ['runRequests', r, 'steps', s, 'stepIndex'], message: 'steps must be in order from 0 and below stepCount' });
        }
      });
    });
    const batchSteps = new Set<number>();
    state.batches.forEach((batch, b) => {
      if (batchSteps.has(batch.stepIndex)) {
        ctx.addIssue({ code: 'custom', path: ['batches', b, 'stepIndex'], message: 'duplicate batch step index' });
      }
      batchSteps.add(batch.stepIndex);
    });
  });

export type StepResult = z.infer<typeof stepResultSchema>;
export type RunRequestState = z.infer<typeof runRequestStateSchema>;
export type BatchRecord = z.infer<typeof batchRecordSchema>;
export type StateFile = z.infer<typeof stateFileSchema>;
