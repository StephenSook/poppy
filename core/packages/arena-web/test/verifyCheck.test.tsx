// @vitest-environment jsdom
import { cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  VERIFY_DIFFERENT_TEXT,
  VERIFY_FAILED_TEXT,
  VERIFY_SAME_TEXT,
  VERIFY_TEST_IDS as V,
  VERDICT_SCREEN_TEST_IDS,
} from '../src/index.ts';
import {
  FIXTURE_ROUND_ID,
  WAIT,
  jsonReply,
  realRecomputeBody,
  renderVerdict,
  stubVerdictFetch,
} from './fixtures/renderVerdict.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function byId(root: ParentNode, id: string): HTMLElement | null {
  return root.querySelector(`[data-testid="${id}"]`);
}

async function openAndVerify(body: unknown) {
  stubVerdictFetch(() => jsonReply(body));
  const view = renderVerdict(`/verdicts/${FIXTURE_ROUND_ID}`);
  await waitFor(() => expect(byId(view.container, V.button)).not.toBeNull(), WAIT);
  const button = byId(view.container, V.button) as HTMLElement;
  fireEvent.click(button);
  return { ...view, button };
}

describe('Verify_Check on the verdict detail view', () => {
  it('shows same bytes for real recompute data', async () => {
    const { container, button } = await openAndVerify(realRecomputeBody());
    const result = byId(container, V.result) as HTMLElement;
    await waitFor(() => expect(result.textContent).toContain(VERIFY_SAME_TEXT), WAIT);
    expect(result.getAttribute('aria-live')).toBe('polite');
    expect(result.textContent).not.toContain(VERIFY_DIFFERENT_TEXT);
    // Secondary, not the one primary action.
    expect(button.className).not.toContain('bg-poppy ');
    // The verdict blocks from the detail view are still there.
    expect(byId(container, VERDICT_SCREEN_TEST_IDS.detail)).not.toBeNull();
  });

  it('shows different with the position and both byte values for tampered text', async () => {
    const original = 'seed-real-recompute-1';
    const body = realRecomputeBody({ tamper: (t) => t.replace(original, 'seed-real-recompute-2') });
    const untouched = (realRecomputeBody() as { ratingVerdictText: string }).ratingVerdictText;
    const expectedPosition = new TextEncoder().encode(untouched.slice(0, untouched.indexOf(original) + 20)).length;
    const { container } = await openAndVerify(body);
    await waitFor(() => expect(byId(container, V.position)).not.toBeNull(), WAIT);
    expect((byId(container, V.result) as HTMLElement).textContent).toContain(VERIFY_DIFFERENT_TEXT);
    expect(byId(container, V.position)?.textContent).toBe(String(expectedPosition));
    expect(byId(container, V.recomputedByte)?.textContent).toBe(String('1'.charCodeAt(0)));
    expect(byId(container, V.storedByte)?.textContent).toBe(String('2'.charCodeAt(0)));
    expect((byId(container, V.result) as HTMLElement).textContent).not.toContain(VERIFY_SAME_TEXT);
  });

  it('says it could not run, and never shows same bytes, when the engine refuses the data', async () => {
    const real = realRecomputeBody() as { recompute: { seedCommitment: string } };
    const broken = { ...real, recompute: { ...real.recompute, seedCommitment: 'b'.repeat(64) } };
    const { container } = await openAndVerify(broken);
    const result = byId(container, V.result) as HTMLElement;
    await waitFor(() => expect(result.textContent).toContain(VERIFY_FAILED_TEXT), WAIT);
    expect(result.textContent).not.toContain(VERIFY_SAME_TEXT);
  });
});
