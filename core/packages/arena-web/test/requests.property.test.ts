// @vitest-environment jsdom
import { configureApiClient } from '@poppy/api-client';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  IDEMPOTENCY_KEY_HEADER,
  claimSeatRequest,
  createClaimKey,
  redeemRequest,
  setSessionToken,
  submitBallotRequest,
} from '../src/index.ts';

interface Captured {
  url: string;
  method: string | undefined;
  headers: Record<string, string>;
  body: string | undefined;
}

let captured: Captured[] = [];

beforeEach(() => {
  captured = [];
  sessionStorage.clear();
  configureApiClient('https://api.example.test');
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      captured.push({
        url,
        method: init?.method,
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: typeof init?.body === 'string' ? init.body : undefined,
      });
      return Promise.resolve(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
      );
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

const nonEmpty = fc.string({ minLength: 1, maxLength: 64 });

describe('Feature: vote-ui, Property 4: Redeem request body holds only invitationCode', () => {
  // **Validates: Requirements 3.3**
  it('Feature: vote-ui, Property 4: body is exactly { invitationCode }', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ minLength: 1, maxLength: 256 }), async (code) => {
        captured = [];
        await redeemRequest(code);
        expect(captured).toHaveLength(1);
        expect(captured[0]?.method).toBe('POST');
        expect(captured[0]?.url).toContain('/v1/invitations/redeem');
        expect(JSON.parse(captured[0]?.body ?? 'null')).toStrictEqual({ invitationCode: code });
        expect(captured[0]?.headers['authorization']).toBeUndefined();
      }),
      { numRuns: 100 },
    );
  });
});

describe('Feature: vote-ui, Property 6: Idempotency-Key is stable across retries of one claim and fresh per claim', () => {
  // **Validates: Requirements 4.1**
  it('Feature: vote-ui, Property 6: same key over retries of one claim', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), (retries) => {
        const key = createClaimKey();
        const seen = Array.from({ length: retries }, () => key());
        expect(new Set(seen).size).toBe(1);
        expect(seen[0]).toMatch(/^[0-9a-f-]{36}$/);
      }),
      { numRuns: 100 },
    );
  });

  it('Feature: vote-ui, Property 6: independent claims get different keys', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 20 }), (claims) => {
        const keys = Array.from({ length: claims }, () => createClaimKey()());
        expect(new Set(keys).size).toBe(claims);
      }),
      { numRuns: 100 },
    );
  });

  it('Feature: vote-ui, Property 6: retries send the same Idempotency-Key header', async () => {
    await fc.assert(
      fc.asyncProperty(nonEmpty, fc.integer({ min: 1, max: 5 }), async (roundId, retries) => {
        captured = [];
        const key = createClaimKey();
        for (let i = 0; i < retries; i += 1) await claimSeatRequest(roundId, key());
        const sent = captured.map((c) => c.headers[IDEMPOTENCY_KEY_HEADER.toLowerCase()]);
        expect(sent).toHaveLength(retries);
        expect(new Set(sent).size).toBe(1);
        expect(sent[0]).toBeTruthy();
      }),
      { numRuns: 100 },
    );
  });
});

describe('Feature: vote-ui, Property 11: Ballot request body and header shape is exact', () => {
  // **Validates: Requirements 4.10**
  it('Feature: vote-ui, Property 11: body is exactly { pairId, ballotToken, choice }, no Idempotency-Key', async () => {
    setSessionToken('voter-token');
    await fc.assert(
      fc.asyncProperty(
        nonEmpty,
        nonEmpty,
        nonEmpty,
        fc.constantFrom(...(['left', 'right', 'tie'] as const)),
        async (roundId, pairId, ballotToken, choice) => {
          captured = [];
          await submitBallotRequest(roundId, { pairId, ballotToken, choice });
          expect(captured).toHaveLength(1);
          expect(captured[0]?.method).toBe('POST');
          expect(JSON.parse(captured[0]?.body ?? 'null')).toStrictEqual({
            pairId,
            ballotToken,
            choice,
          });
          expect(captured[0]?.headers['idempotency-key']).toBeUndefined();
          expect(captured[0]?.headers['authorization']).toBe('Bearer voter-token');
        },
      ),
      { numRuns: 100 },
    );
  });
});
