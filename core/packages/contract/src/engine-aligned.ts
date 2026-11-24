import { z } from 'zod';
import { ENGINE_ERROR_CODES } from '@poppy/engine/browser';
import { HashSchema } from './common.js';

/**
 * Schemas that must match the engine's public types exactly. The type-equality tests under
 * test/ prove it, so an engine change fails this package's typecheck.
 *
 * Runtime imports come only from @poppy/engine/browser. Choice, EvidenceClass, RoundStatus,
 * SeatStatus and TaskCommitment are not all exported by the browser entry, so they are declared
 * here as literals and proven equal to the server entry's types in tests.
 */

/**
 * Most characters in one PairView output. The engine exports no such constant and its PairView
 * has no length bound, so the bound is declared here (Requirement 10.15). A max length does not
 * change the TypeScript type, so the type-equality test still holds.
 */
export const MAX_PAIR_OUTPUT_LENGTH = 262144;

export const ChoiceSchema = z.enum(['left', 'right', 'tie']);
export const EvidenceClassSchema = z.enum(['counted', 'judge', 'guest']);
export const RoundStatusSchema = z.enum(['open', 'complete', 'closed']);
export const SeatStatusSchema = z.enum(['open', 'filled', 'excluded', 'released']);
export const EngineErrorCodeSchema = z.enum(ENGINE_ERROR_CODES);

export const RoundPlanSchema = z
  .object({
    workflowsPerArena: z.number().int().positive(),
    tasksPerWorkflow: z.number().int().positive(),
    countedBallotsPerTaskPerWorkflow: z.number().int().positive(),
    seats: z.number().int().positive(),
    ballotsPerSeat: z.number().int().positive(),
    tasksPerWorkflowPerSeat: z.number().int().positive(),
  })
  .meta({ id: 'RoundPlan' });

/** Exactly the five fields of the engine PairView. A sixth or a missing field is refused. */
export const PairViewSchema = z
  .strictObject({
    pairId: z.string().min(1),
    leftOutputId: z.string().min(1),
    rightOutputId: z.string().min(1),
    leftOutput: z.string().max(MAX_PAIR_OUTPUT_LENGTH),
    rightOutput: z.string().max(MAX_PAIR_OUTPUT_LENGTH),
  })
  .meta({ id: 'PairView' });

/** Exactly VoterBallotSubmission. Nothing else is read from a client. */
export const VoterBallotSubmissionSchema = z
  .strictObject({
    pairId: z.string().min(1),
    ballotToken: z.string().min(1),
    choice: ChoiceSchema,
  })
  .meta({ id: 'VoterBallotSubmission' });

/** A sealed task's id and the hash of its body. Never a body. */
export const TaskCommitmentSchema = z
  .object({
    taskId: z.string().min(1),
    commitment: HashSchema,
  })
  .meta({ id: 'TaskCommitment' });

/** One counted ballot after the server translates a side to an arm. */
export const RatingResultSchema = z.enum(['workflow', 'baseline', 'tie']);
