import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// Read-only checks against a deployed URL. This file never redeems a code, never opens /vote,
// and never casts a ballot. The ids and texts below are the ones the shared arena screens render.
const HOME_SCREEN_ID = 'home-screen';
const STATUS_BAND_ID = 'home-band';
const VERDICT_EMPTY_ID = 'verdict-empty';
const VERDICT_ITEM_ID = 'verdict-list-item';
const VERDICT_EMPTY_TEXT = 'No verdicts are out yet.';

const WIDTHS = [390, 1280] as const;

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(
    results.violations.map((violation) => violation.id),
    'axe violations',
  ).toEqual([]);
}

test.describe('deployed app, read only', () => {
  test('Home shows its heading and the status band', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId(HOME_SCREEN_ID)).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByTestId(STATUS_BAND_ID)).toBeVisible();
  });

  test('Results shows the list or the empty state, whichever the API reports', async ({
    page,
    request,
  }) => {
    const response = await request.get('/v1/verdicts');
    expect(response.ok(), 'GET /v1/verdicts status').toBe(true);
    const body = (await response.json()) as { items?: unknown };
    expect(Array.isArray(body.items), 'verdicts response has an items array').toBe(true);
    const count = (body.items as unknown[]).length;

    await page.goto('/verdicts');
    await expect(page.getByRole('heading', { level: 1, name: 'Verdicts' })).toBeVisible();
    if (count === 0) {
      await expect(page.getByTestId(VERDICT_EMPTY_ID)).toBeVisible();
      await expect(page.getByTestId(VERDICT_EMPTY_ID)).toContainText(VERDICT_EMPTY_TEXT);
    } else {
      await expect(page.getByTestId(VERDICT_ITEM_ID).first()).toBeVisible();
      await expect(page.getByTestId(VERDICT_EMPTY_ID)).toHaveCount(0);
    }
  });

  for (const width of WIDTHS) {
    test(`Home is axe clean at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await expect(page.getByTestId(HOME_SCREEN_ID)).toBeVisible();
      await expectNoAxeViolations(page);
    });

    test(`Results is axe clean at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/verdicts');
      await expect(page.getByRole('heading', { level: 1, name: 'Verdicts' })).toBeVisible();
      await expectNoAxeViolations(page);
    });
  }
});
