import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  CursorPageQuery,
  HashSchema,
  IdempotencyKeyHeaderSchema,
  IdempotencyKeySchema,
  IdSchema,
  IsoTimeSchema,
  RequestIdSchema,
  request,
  response,
} from '../src/index.js';

describe('RequestIdSchema', () => {
  it('accepts 1 and 128 characters', () => {
    expect(RequestIdSchema.safeParse('a').success).toBe(true);
    expect(RequestIdSchema.safeParse('a'.repeat(128)).success).toBe(true);
  });
  it('refuses 0 and 129 characters', () => {
    expect(RequestIdSchema.safeParse('').success).toBe(false);
    expect(RequestIdSchema.safeParse('a'.repeat(129)).success).toBe(false);
  });
});

describe('IdempotencyKeySchema', () => {
  it('accepts 1 and 128 printable characters, including 0x21 and 0x7e', () => {
    expect(IdempotencyKeySchema.safeParse('!').success).toBe(true);
    expect(IdempotencyKeySchema.safeParse('~').success).toBe(true);
    expect(IdempotencyKeySchema.safeParse('k'.repeat(128)).success).toBe(true);
  });
  it('refuses 0 and 129 characters', () => {
    expect(IdempotencyKeySchema.safeParse('').success).toBe(false);
    expect(IdempotencyKeySchema.safeParse('k'.repeat(129)).success).toBe(false);
  });
  it('refuses a space, a control character, DEL and a non-ASCII character', () => {
    expect(IdempotencyKeySchema.safeParse('a b').success).toBe(false);
    expect(IdempotencyKeySchema.safeParse(' ').success).toBe(false);
    expect(IdempotencyKeySchema.safeParse('a\u0001b').success).toBe(false);
    expect(IdempotencyKeySchema.safeParse('a\nb').success).toBe(false);
    expect(IdempotencyKeySchema.safeParse('a\u007fb').success).toBe(false);
    expect(IdempotencyKeySchema.safeParse('a\u00e9b').success).toBe(false);
  });
  it('header schema requires the key', () => {
    expect(IdempotencyKeyHeaderSchema.safeParse({ 'idempotency-key': 'abc' }).success).toBe(true);
    expect(IdempotencyKeyHeaderSchema.safeParse({}).success).toBe(false);
  });
});

describe('HashSchema', () => {
  const ok = 'a1'.repeat(32);
  it('accepts 64 lowercase hex characters', () => {
    expect(ok).toHaveLength(64);
    expect(HashSchema.safeParse(ok).success).toBe(true);
  });
  it('refuses uppercase hex', () => {
    expect(HashSchema.safeParse(ok.toUpperCase()).success).toBe(false);
  });
  it('refuses 63 and 65 characters', () => {
    expect(HashSchema.safeParse(ok.slice(1)).success).toBe(false);
    expect(HashSchema.safeParse(`${ok}a`).success).toBe(false);
  });
  it('refuses non-hex characters', () => {
    expect(HashSchema.safeParse(`g${ok.slice(1)}`).success).toBe(false);
  });
});

describe('request() and response()', () => {
  const Req = request({ name: z.string() });
  const Res = response({ name: z.string() });

  it('request() refuses an extra key', () => {
    expect(Req.safeParse({ name: 'x' }).success).toBe(true);
    expect(Req.safeParse({ name: 'x', extra: 1 }).success).toBe(false);
  });
  it('response() accepts an extra key and keeps it out of the schema contract', () => {
    const parsed = Res.safeParse({ requestId: 'r1', name: 'x', extra: 1 });
    expect(parsed.success).toBe(true);
  });
  it('response() requires a valid requestId', () => {
    expect(Res.safeParse({ name: 'x' }).success).toBe(false);
    expect(Res.safeParse({ requestId: '', name: 'x' }).success).toBe(false);
    expect(Res.safeParse({ requestId: 'a'.repeat(129), name: 'x' }).success).toBe(false);
  });
  it('response() lists requestId as required in its JSON schema', () => {
    const json = z.toJSONSchema(Res, { io: 'output' }) as { required?: string[] };
    expect(json.required).toContain('requestId');
  });
});

describe('IdSchema, IsoTimeSchema and CursorPageQuery', () => {
  it('bounds ids at 1 to 128', () => {
    expect(IdSchema.safeParse('a').success).toBe(true);
    expect(IdSchema.safeParse('a'.repeat(128)).success).toBe(true);
    expect(IdSchema.safeParse('').success).toBe(false);
    expect(IdSchema.safeParse('a'.repeat(129)).success).toBe(false);
  });
  it('accepts ISO times and refuses other strings', () => {
    expect(IsoTimeSchema.safeParse('2026-01-02T03:04:05Z').success).toBe(true);
    expect(IsoTimeSchema.safeParse('yesterday').success).toBe(false);
  });
  it('limits 1 to 100, coerces from strings and refuses unknown keys', () => {
    expect(CursorPageQuery.safeParse({ limit: '1' }).success).toBe(true);
    expect(CursorPageQuery.safeParse({ limit: 100 }).success).toBe(true);
    expect(CursorPageQuery.safeParse({ limit: 0 }).success).toBe(false);
    expect(CursorPageQuery.safeParse({ limit: 101 }).success).toBe(false);
    expect(CursorPageQuery.safeParse({ cursor: '' }).success).toBe(false);
    expect(CursorPageQuery.safeParse({ other: 1 }).success).toBe(false);
    expect(CursorPageQuery.safeParse({}).success).toBe(true);
  });
});
