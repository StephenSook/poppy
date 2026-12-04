// @vitest-environment jsdom
import { cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ERROR_PANEL_TEST_IDS, HOME_EMPTY_TEXT, HOME_INTRO_TEXT, HOME_LIGHTS_OUT, HOME_TEST_IDS as IDS } from '../src/index.ts';
import { capitalisedBrandPattern } from './fixtures/brandCase.ts';
import { buildProblem } from './fixtures/problems.ts';
import { arenasBody, renderHome, stubArenasResponse } from './fixtures/renderHome.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function byId(container: HTMLElement, id: string): HTMLElement | null {
  return container.querySelector(`[data-testid="${id}"]`);
}

describe('Home_Screen', () => {
  it('shows the empty text and the Lights out touch for an empty list, with both fixed links', async () => {
    stubArenasResponse(200, JSON.stringify(arenasBody([])));
    const { container } = renderHome();
    await waitFor(() => expect(byId(container, IDS.empty)).not.toBeNull());
    expect(container.textContent).toContain(HOME_EMPTY_TEXT);
    expect(container.textContent).toContain(HOME_LIGHTS_OUT);
    expect(byId(container, IDS.inviteLink)?.getAttribute('href')).toBe('/join');
    expect(byId(container, IDS.inviteLink)?.textContent).toBe('Have an invite code?');
    expect(byId(container, IDS.verdictsLink)?.getAttribute('href')).toBe('/verdicts');
  });

  it('shows the one-line intro on the home screen', async () => {
    stubArenasResponse(200, JSON.stringify(arenasBody([])));
    const { container } = renderHome();
    await waitFor(() => expect(byId(container, IDS.empty)).not.toBeNull());
    expect(byId(container, IDS.intro)?.textContent).toBe(HOME_INTRO_TEXT);
    expect(HOME_INTRO_TEXT.split(/\s+/).length).toBeLessThanOrEqual(25);
  });

  it('links Judge code to /judge', async () => {
    stubArenasResponse(200, JSON.stringify(arenasBody([])));
    const { container } = renderHome();
    await waitFor(() => expect(byId(container, IDS.empty)).not.toBeNull());
    expect(byId(container, IDS.judgeLink)?.getAttribute('href')).toBe('/judge');
    expect(byId(container, IDS.judgeLink)?.textContent).toBe('Judge code');
  });

  it('shows the empty text when every arena is filtered out by kind', async () => {
    stubArenasResponse(
      200,
      JSON.stringify(
        arenasBody([{ arenaId: 'a1', currentRoundId: 'r1', name: 'Other', seeded: false, summary: 's', arenaKind: 'writing' }]),
      ),
    );
    const { container } = renderHome();
    await waitFor(() => expect(byId(container, IDS.empty)).not.toBeNull());
    expect(container.textContent).not.toContain('Other');
  });

  it('shows the arenas whose kind matches the config and hides one that does not', async () => {
    stubArenasResponse(
      200,
      JSON.stringify(
        arenasBody([
          { arenaId: 'a1', currentRoundId: 'r1', name: 'First match', seeded: true, summary: 'one', arenaKind: 'design' },
          { arenaId: 'a2', currentRoundId: null, name: 'Same kind', seeded: false, summary: 'two', arenaKind: 'design' },
          { arenaId: 'a3', currentRoundId: 'r3', name: 'Other kind', seeded: false, summary: 'three', arenaKind: 'writing' },
        ]),
      ),
    );
    const { container } = renderHome();
    await waitFor(() => expect(byId(container, IDS.list)).not.toBeNull());
    const items = [...container.querySelectorAll(`[data-testid="${IDS.item}"]`)];
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toContain('seeded');
    expect(items[0]?.querySelector(`[data-testid="${IDS.join}"]`)).not.toBeNull();
    expect(items[1]?.querySelector(`[data-testid="${IDS.join}"]`)).toBeNull();
    expect(container.textContent).not.toContain('Other kind');
  });

  it('shows the Error_Panel with retry on failure, and retry requests again', async () => {
    const problem = buildProblem('internal-error', 'req-home-err', {});
    stubArenasResponse(500, JSON.stringify(problem), 'application/problem+json');
    const { container } = renderHome();
    await waitFor(() => expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).not.toBeNull());
    expect(container.textContent).toContain(HOME_LIGHTS_OUT);
    const fetchStub = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const before = fetchStub.mock.calls.length;
    const retry = byId(container, ERROR_PANEL_TEST_IDS.retry);
    expect(retry).not.toBeNull();
    fireEvent.click(retry as HTMLElement);
    await waitFor(() => expect(fetchStub.mock.calls.length).toBeGreaterThan(before));
  });

  it('writes poppy only in lowercase', async () => {
    stubArenasResponse(200, JSON.stringify(arenasBody([])));
    const { container } = renderHome();
    await waitFor(() => expect(byId(container, IDS.empty)).not.toBeNull());
    expect(container.textContent).not.toMatch(capitalisedBrandPattern());
  });
});
