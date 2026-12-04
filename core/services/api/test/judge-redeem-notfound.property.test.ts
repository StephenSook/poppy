/**
 * V1 not-found sameness, against a migrated database. Runs only when TEST_DATABASE_URL is set,
 * like the other API tests.
 *
 * Feature: practice, Property 4
 * An unknown code, a used judge code, an expired judge code and an unknown voter code all get the
 * same status, the same headers and the same body bytes. The only parts allowed to differ are the
 * per-request id fields (`requestId`, `instance`, and the X-Request-Id header). Those carry the
 * request's own uuid, so each response is compared after that uuid is replaced by a fixed marker.
 *
 * **Validates: Requirements 1.4**
 */
import { randomUUID } from 'node:crypto';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/deps.ts';
import { HAS_DB, makeWorld, seeded, type TestWorld } from './helpers.ts';

const NUM_RUNS = 100;
const REQUEST_ID_MARKER = '<request-id>';

interface Observed {
  readonly status: number;
  readonly headers: readonly (readonly [string, string])[];
  readonly body: string;
}

const code = fc.stringMatching(/^[A-Za-z0-9_-]{8,64}$/);

describe.skipIf(!HAS_DB)('Feature: practice, Property 4 byte-identical not-found on redeem', () => {
  let world: TestWorld;
  let roundId: string;
  let accountLinkId: string;

  beforeAll(async () => {
    world = makeWorld();
    roundId = (await seeded(world)).roundId;
    accountLinkId = randomUUID();
    await world.deps.pool.query('INSERT INTO account_links (id, cognito_sub, created_at) VALUES ($1, $2, $3)', [
      accountLinkId,
      `test-judge-${accountLinkId}`,
      new Date(world.clock.now).toISOString(),
    ]);
  });

  afterAll(async () => {
    await world.close();
  });

  async function insertJudgeInvitation(plainCode: string, kind: 'used' | 'expired'): Promise<void> {
    const now = world.clock.now;
    const hour = 3600 * 1000;
    const redeemedAt = kind === 'used' ? new Date(now - hour).toISOString() : null;
    const expiresAt = new Date(kind === 'used' ? now + hour : now - hour).toISOString();
    await world.deps.pool.query(
      `INSERT INTO judge_invitations (id, code_hash, round_id, account_link_id, redeemed_at, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [randomUUID(), sha256Hex(plainCode), roundId, accountLinkId, redeemedAt, new Date(now - 2 * hour).toISOString(), expiresAt],
    );
  }

  async function redeem(invitationCode: string): Promise<Observed> {
    const response = await world.app.request('/v1/invitations/redeem', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ invitationCode }),
    });
    const raw = await response.text();
    const parsed = JSON.parse(raw) as { requestId?: unknown };
    const requestId = String(parsed.requestId);
    const headerId = response.headers.get('x-request-id');
    expect(headerId, 'X-Request-Id matches body requestId').toBe(requestId);
    const scrub = (text: string): string => text.split(requestId).join(REQUEST_ID_MARKER);
    const headers = [...response.headers.entries()]
      .filter(([name]) => name.toLowerCase() !== 'x-request-id')
      .map(([name, value]) => [name.toLowerCase(), scrub(value)] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return { status: response.status, headers, body: scrub(raw) };
  }

  it('Feature: practice, Property 4: unknown, used, expired judge and unknown voter codes give identical not-found', async () => {
    await fc.assert(
      fc.asyncProperty(code, code, code, code, async (unknownCode, voterCode, usedSeed, expiredSeed) => {
        // Suffix a uuid so generated codes never collide across runs or with each other.
        const usedCode = `${usedSeed}-${randomUUID()}`;
        const expiredCode = `${expiredSeed}-${randomUUID()}`;
        await insertJudgeInvitation(usedCode, 'used');
        await insertJudgeInvitation(expiredCode, 'expired');

        const unknown = await redeem(`${unknownCode}-${randomUUID()}`);
        const used = await redeem(usedCode);
        const expired = await redeem(expiredCode);
        const unknownVoter = await redeem(`voter-${voterCode}-${randomUUID()}`);

        expect(unknown.status).toBe(404);
        expect(unknown.headers.find(([name]) => name === 'content-type')?.[1]).toMatch(/^application\/problem\+json/);
        expect(used).toStrictEqual(unknown);
        expect(expired).toStrictEqual(unknown);
        expect(unknownVoter).toStrictEqual(unknown);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
