// @vitest-environment jsdom
import { cleanup, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HOME_TEST_IDS as IDS, arenaMatchesConfig, validateArenaConfig } from '../src/index.ts';
import type { ArenaConfig } from '../src/index.ts';
import { arenasBody, renderHome, stubArenasResponse, type ArenaFixtureItem } from './fixtures/renderHome.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const word = fc.stringMatching(/^[a-z0-9]{3,12}$/);

const kindArb = fc.stringMatching(/^[a-z]{1,8}$/);

function itemsArb(withKinds: boolean): fc.Arbitrary<ArenaFixtureItem[]> {
  return fc
    .array(
      fc.record({
        name: word,
        summary: word,
        seeded: fc.boolean(),
        hasRound: fc.boolean(),
        kind: withKinds ? fc.option(kindArb, { nil: undefined }) : fc.constant(undefined),
      }),
      { maxLength: 6 },
    )
    .map((rows) =>
      rows.map(
        (row, i): ArenaFixtureItem => ({
          arenaId: `arena-${String(i)}`,
          currentRoundId: row.hasRound ? `round-${String(i)}` : null,
          name: `n${String(i)}${row.name}`,
          summary: `s${String(i)}${row.summary}`,
          seeded: row.seeded,
          ...(row.kind === undefined ? {} : { arenaKind: row.kind }),
        }),
      ),
    );
}

function config(arenaKind: string | undefined): ArenaConfig {
  return { heading: 'h', statusLine: 's', outputKind: 'html', ...(arenaKind === undefined ? {} : { arenaKind }) };
}

describe('Feature: vote-ui, Property 2: Arena list rendering surfaces every arena\'s fields', () => {
  // **Validates: Requirements 2.1, 2.2, 2.3**
  it('Feature: vote-ui, Property 2: shows name, summary, seeded label and Join link exactly as the list says', async () => {
    await fc.assert(
      fc.asyncProperty(itemsArb(false), async (items) => {
        stubArenasResponse(200, JSON.stringify(arenasBody(items)));
        const { container } = renderHome();
        try {
          await waitFor(() => {
            expect(container.querySelector(`[data-testid="${IDS.list}"], [data-testid="${IDS.empty}"]`)).not.toBeNull();
          });
          const rendered = [...container.querySelectorAll(`[data-testid="${IDS.item}"]`)];
          expect(rendered).toHaveLength(items.length);
          items.forEach((item, i) => {
            const el = rendered[i] as Element;
            expect(el.textContent).toContain(item.name);
            expect(el.textContent).toContain(item.summary);
            expect(el.querySelector(`[data-testid="${IDS.seeded}"]`) !== null).toBe(item.seeded);
            expect(el.querySelector(`[data-testid="${IDS.join}"]`) !== null).toBe(item.currentRoundId !== null);
          });
        } finally {
          cleanup();
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe('Feature: vote-ui, Property 24: arenaMatchesConfig shows an item exactly when it has no arenaKind or its arenaKind equals the config\'s', () => {
  // **Validates: Requirements 1.8, 1.9, 2.7, 2.8**
  it('Feature: vote-ui, Property 24: arenaMatchesConfig is true exactly for no kind or an equal kind', () => {
    fc.assert(
      fc.property(fc.option(kindArb, { nil: undefined }), fc.option(kindArb, { nil: undefined }), (itemKind, configKind) => {
        const item = itemKind === undefined ? {} : { arenaKind: itemKind };
        expect(arenaMatchesConfig(item, config(configKind))).toBe(itemKind === undefined || itemKind === configKind);
      }),
      { numRuns: 100 },
    );
  });

  it('Feature: vote-ui, Property 24: Home shows exactly the items arenaMatchesConfig accepts', async () => {
    await fc.assert(
      fc.asyncProperty(itemsArb(true), fc.option(kindArb, { nil: undefined }), async (items, configKind) => {
        const cfg = config(configKind);
        validateArenaConfig(cfg);
        stubArenasResponse(200, JSON.stringify(arenasBody(items)));
        const { container } = renderHome(cfg);
        try {
          await waitFor(() => {
            expect(container.querySelector(`[data-testid="${IDS.list}"], [data-testid="${IDS.empty}"]`)).not.toBeNull();
          });
          const expected = items.filter((item) => arenaMatchesConfig(item, cfg)).map((item) => item.name);
          const shown = [...container.querySelectorAll(`[data-testid="${IDS.item}"] h2`)].map((h) => h.textContent);
          expect(shown).toStrictEqual(expected);
        } finally {
          cleanup();
        }
      }),
      { numRuns: 100 },
    );
  });
});
