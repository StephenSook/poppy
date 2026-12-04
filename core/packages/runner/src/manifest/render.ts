import { RunnerError } from '../errors.js';
import type { RenderedRequest } from '../model-client/types.js';
import type { Envelope } from '../envelope/load.js';
import type { WorkflowDefinition, WorkflowStep } from './harness-ref.js';

/** Step 0 has no preceding reply, so `{{previous}}` there is refused (2.8). */
export class FirstStepPreviousError extends RunnerError {
  constructor(stepIndex: number) {
    super(
      'FirstStepPreviousError',
      30,
      `Step ${stepIndex} uses {{previous}} but has no preceding step.`,
    );
  }
}

const PLACEHOLDER = /\{\{(task|previous)\}\}/g;

/** The plain-model baseline: one step that passes the task alone. */
export function baselineDefinition(): WorkflowDefinition {
  return { steps: [{ system: '', user: '{{task}}' }] };
}

/** Throws FirstStepPreviousError when the first step's user text holds `{{previous}}`. */
export function assertFirstStepHasNoPrevious(definition: WorkflowDefinition): void {
  const first = definition.steps[0];
  if (first !== undefined && first.user.includes('{{previous}}')) {
    throw new FirstStepPreviousError(0);
  }
}

/**
 * Replaces every `{{task}}` and `{{previous}}` in one left-to-right pass, so replaced text is
 * never searched again for a Placeholder (2.7). `previousReply` is required after Step 0; pass
 * the empty string to render the worst-case count request.
 */
export function renderUser(
  step: WorkflowStep,
  stepIndex: number,
  taskText: string,
  previousReply: string | undefined,
): string {
  if (stepIndex === 0) {
    if (step.user.includes('{{previous}}')) throw new FirstStepPreviousError(stepIndex);
  } else if (previousReply === undefined && step.user.includes('{{previous}}')) {
    throw new RangeError(`Step ${stepIndex} needs the preceding reply.`);
  }
  return step.user.replace(PLACEHOLDER, (_match, name: string) =>
    name === 'task' ? taskText : (previousReply ?? ''),
  );
}

/**
 * Final_Step: the step system text, a blank line, then the Output_Instruction; the instruction
 * alone when the system text is empty. Any other step: the system text unchanged (2.9, 2.10).
 * An empty Output_Instruction adds nothing.
 */
export function renderSystem(step: WorkflowStep, isFinalStep: boolean, outputInstruction: string): string {
  if (!isFinalStep || outputInstruction === '') return step.system;
  return step.system === '' ? outputInstruction : `${step.system}\n\n${outputInstruction}`;
}

/**
 * Builds one Step request from the Envelope and the rendered text. Uses the Envelope's model,
 * effort and max_tokens, no sampling parameter, and no `system` when the text is empty (2.5,
 * 2.6, 2.11).
 */
export function buildRenderedRequest(
  envelope: Envelope,
  step: WorkflowStep,
  stepIndex: number,
  isFinalStep: boolean,
  taskText: string,
  previousReply: string | undefined,
): RenderedRequest {
  const system = renderSystem(step, isFinalStep, envelope.output_instruction);
  const user = renderUser(step, stepIndex, taskText, previousReply);
  return {
    model: envelope.model,
    effort: envelope.effort,
    maxOutputTokens: envelope.max_tokens,
    ...(system === '' ? {} : { system }),
    messages: [{ role: 'user', content: user }],
  };
}
