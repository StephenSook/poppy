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

/** The recorded result of one Step of one Run_Request. */
export const stepResultSchema = z.strictObject({
  stepIndex: count,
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
  stepCount: z.number().int().positive(),
  steps: z.array(stepResultSchema),
});

/**
 * One Step_Batch per Step index. `createStarted` is written before the create call, so a record
 * with no `batchId` means the id was lost and the create must not be repeated.
 */
export const batchRecordSchema = z.strictObject({
  stepIndex: count,
  createStarted: z.literal(true),
  batchId: z.string().min(1).optional(),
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
    state.runRequests.forEach((request, r) => {
      if (runIds.has(request.runId)) {
        ctx.addIssue({ code: 'custom', path: ['runRequests', r, 'runId'], message: 'duplicate run id' });
      }
      runIds.add(request.runId);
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
