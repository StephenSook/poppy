import { canonicalJson, sha256Hex } from '../hash';

export interface WorkflowStep {
  readonly system: string;
  readonly user: string;
}

/** The exact object the Harness_Ref is computed over. */
export interface WorkflowDefinition {
  readonly steps: readonly WorkflowStep[];
}

/**
 * Harness_Ref: SHA-256 hex of the canonical JSON of `{ steps }`, taken as given.
 * Nothing is added, removed or reordered.
 */
export function computeHarnessRef(definition: WorkflowDefinition): string {
  return sha256Hex(canonicalJson({ steps: definition.steps }));
}
