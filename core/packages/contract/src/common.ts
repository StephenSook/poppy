import { z } from 'zod';

export const RequestIdSchema = z.string().min(1).max(128).meta({ id: 'RequestId' });

/** Every JSON success body is built with this. Response objects are not strict, so a field may be added later. */
export const response = <T extends z.ZodRawShape>(shape: T) =>
  z.object({ requestId: RequestIdSchema, ...shape });

/** Every voter-class (blinded) response is built with this. It is closed: an extra key is refused, and the published schema says additionalProperties false. */
export const voterResponse = <T extends z.ZodRawShape>(shape: T) =>
  z.strictObject({ requestId: RequestIdSchema, ...shape });

/** Every request body is built with this. Unknown fields are refused. */
export const request = <T extends z.ZodRawShape>(shape: T) => z.strictObject(shape);

/** Opaque server ids. */
export const IdSchema = z.string().min(1).max(128);

/** Wire time. The engine uses epoch milliseconds; the API converts at the edge. */
export const IsoTimeSchema = z.iso.datetime();

/** SHA-256 of the UTF-8 bytes, lowercase hex, exactly 64 characters. */
export const HashSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/)
  .meta({ id: 'Hash' });

/** Cursor page query. The limit bound is a design choice, not a measurement. */
export const CursorPageQuery = request({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/** Idempotency-Key value: 1 to 128 printable ASCII characters (0x21 to 0x7E). */
export const IdempotencyKeySchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[\x21-\x7e]+$/)
  .meta({ id: 'IdempotencyKey' });

/** Header object for routes that take an Idempotency-Key. Other headers are ignored, not refused. */
export const IdempotencyKeyHeaderSchema = z.object({
  'idempotency-key': IdempotencyKeySchema,
});
