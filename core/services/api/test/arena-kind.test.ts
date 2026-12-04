/**
 * GET /v1/arenas returns arenaKind exactly as stored in arenas.arena_kind, and keeps every
 * other ArenaListResponse member. Runs only when TEST_DATABASE_URL is set.
 *
 * The two arenas below are TEST FIXTURES with opaque kind strings. They are not real arenas.
 *
 * **Validates: Requirements 8.1, 8.2, 8.3, 11.1, 11.8**
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_DB, call, makeWorld, type TestWorld } from './helpers.ts';

interface ListItem {
  arenaId: string;
  arenaKind: string;
  name: string;
  summary: string;
  currentRoundId: string | null;
  seeded: boolean;
}

describe.skipIf(!HAS_DB)('GET /v1/arenas arenaKind (database)', () => {
  let world: TestWorld;
  const fixtures: { id: string; kind: string; name: string; summary: string }[] = [];

  beforeAll(async () => {
    world = makeWorld();
    const at = new Date(world.clock.now).toISOString();
    for (const kind of ['kind-a', 'kind-b']) {
      const fixture = {
        id: randomUUID(),
        kind,
        name: `TEST FIXTURE arena ${kind}`,
        summary: 'TEST FIXTURE created by the API test suite.',
      };
      fixtures.push(fixture);
      await world.deps.pool.query(
        'INSERT INTO arenas (id, arena_kind, name, summary, seeded, created_at) VALUES ($1, $2, $3, $4, false, $5)',
        [fixture.id, fixture.kind, fixture.name, fixture.summary, at],
      );
    }
  });

  afterAll(async () => {
    await world.close();
  });

  it('returns arenaKind equal to the stored arena_kind for every arena', async () => {
    const response = await call(world, 'GET', '/v1/arenas');
    expect(response.status).toBe(200);
    const list = response.body['arenas'] as ListItem[];

    const stored = await world.deps.pool.query<{ id: string; arena_kind: string }>('SELECT id, arena_kind FROM arenas');
    expect(list.length).toBe(stored.rows.length);
    for (const row of stored.rows) {
      const item = list.find((entry) => entry.arenaId === row.id);
      expect(item).toBeDefined();
      expect(item?.arenaKind).toBe(row.arena_kind);
    }
    for (const fixture of fixtures) {
      expect(list.find((entry) => entry.arenaId === fixture.id)?.arenaKind).toBe(fixture.kind);
    }
  });

  it('keeps every existing ArenaListResponse member', async () => {
    const response = await call(world, 'GET', '/v1/arenas');
    expect(typeof response.body['requestId']).toBe('string');
    const list = response.body['arenas'] as ListItem[];
    for (const fixture of fixtures) {
      const item = list.find((entry) => entry.arenaId === fixture.id);
      expect(item).toBeDefined();
      expect(Object.keys(item ?? {}).sort()).toEqual(
        ['arenaId', 'arenaKind', 'currentRoundId', 'name', 'seeded', 'summary'],
      );
      expect(item?.name).toBe(fixture.name);
      expect(item?.summary).toBe(fixture.summary);
      expect(item?.currentRoundId).toBeNull();
      expect(item?.seeded).toBe(false);
    }
  });
});
