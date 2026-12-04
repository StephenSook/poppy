import { z } from 'zod';
import { EnvelopeMismatchError, EnvelopeMissingError } from '../errors.js';

/** The one model the runner accepts. */
export const REQUIRED_MODEL = 'claude-sonnet-5-5';

/** Exactly these four fields, no other (2.2). */
export const envelopeSchema = z.strictObject({
  model: z.string(),
  effort: z.string().min(1),
  max_tokens: z.number().int().positive(),
  output_instruction: z.string(),
});

export type Envelope = z.infer<typeof envelopeSchema>;

export interface LoadedEnvelope {
  readonly envelope: Envelope;
  readonly envelopeHash: string;
}

/** Read access to `arena_envelopes`. The real one wraps Drizzle. Tests inject a fake. */
export interface EnvelopeDb {
  /** The `envelope` jsonb of the row with this `envelope_hash`, or undefined when none. */
  findEnvelopeByHash(envelopeHash: string): Promise<unknown | undefined>;
}

/**
 * Loads the Envelope by `envelope_hash`. Throws EnvelopeMissingError when absent (2.4), and
 * EnvelopeMismatchError when the field set differs (2.2) or the model is not claude-sonnet-5-5
 * (2.3). Messages name field names and the model name only.
 */
export async function loadEnvelope(db: EnvelopeDb, envelopeHash: string): Promise<LoadedEnvelope> {
  const stored = await db.findEnvelopeByHash(envelopeHash);
  if (stored === undefined || stored === null) throw new EnvelopeMissingError();

  const parsed = envelopeSchema.safeParse(stored);
  if (!parsed.success) {
    const fields = new Set<string>();
    for (const issue of parsed.error.issues) {
      if (issue.code === 'unrecognized_keys') issue.keys.forEach((key) => fields.add(key));
      else fields.add(String(issue.path[0] ?? '(envelope)'));
    }
    throw new EnvelopeMismatchError(
      `The envelope fields do not match. Offending fields: ${[...fields].sort().join(', ')}.`,
    );
  }
  if (parsed.data.model !== REQUIRED_MODEL) {
    throw new EnvelopeMismatchError(
      `The envelope model "${parsed.data.model}" is not ${REQUIRED_MODEL}.`,
    );
  }
  return { envelope: parsed.data, envelopeHash };
}
