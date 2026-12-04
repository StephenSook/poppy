import { z } from 'zod';
import { ManifestValidationError } from '../errors.js';

/** Workflow_Definition: `{ steps: [{ system, user }, ...] }`, at least one step, no extra field. */
export const workflowStepSchema = z.strictObject({
  system: z.string(),
  user: z.string(),
});

export const workflowDefinitionSchema = z.strictObject({
  steps: z.array(workflowStepSchema).min(1),
});

function escapePointerSegment(segment: string | number | symbol): string {
  return String(segment).replace(/~/g, '~0').replace(/\//g, '~1');
}

/** Converts a path of keys and indexes to a JSON pointer. The empty path is the root, `""`. */
export function toJsonPointer(path: readonly (string | number | symbol)[]): string {
  return path.map((segment) => `/${escapePointerSegment(segment)}`).join('');
}

/**
 * One line per invalid field: `<json pointer>: <message>`. Zod messages name the expected type
 * and, for an unknown key, the key name. They never echo a field value.
 */
export function describeIssues(error: z.ZodError): readonly string[] {
  const lines: string[] = [];
  for (const issue of error.issues) {
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) {
        lines.push(`${toJsonPointer([...issue.path, key])}: Unrecognized key.`);
      }
    } else {
      lines.push(`${toJsonPointer(issue.path) || '/'}: ${issue.message}`);
    }
  }
  return lines;
}

/** Parses a Workflow_Definition. Throws ManifestValidationError listing each invalid pointer. */
export function parseWorkflowDefinition(value: unknown): z.infer<typeof workflowDefinitionSchema> {
  const parsed = workflowDefinitionSchema.safeParse(value);
  if (!parsed.success) {
    throw new ManifestValidationError(
      `Invalid workflow definition:\n${describeIssues(parsed.error).join('\n')}`,
    );
  }
  return parsed.data;
}
