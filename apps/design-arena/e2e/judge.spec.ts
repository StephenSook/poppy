import { expect, test } from '@playwright/test';

// The judge practice flow. It runs only when E2E_JUDGE_LINK is set. The link value is never
// logged, put in a test title, or written to a file. Practice ballots never count, and this file
// has no counted-ballot path: it never opens /vote.
const JUDGE_LINK = process.env.E2E_JUDGE_LINK?.trim() ?? '';

const JUDGE_DOOR_ID = 'judge-door';
const JUDGE_ENTER_ID = 'judge-door-enter';
const PRACTICE_SCREEN_ID = 'practice-screen';
const PRACTICE_LEFT_ID = 'practice-choice-left';
const PRACTICE_NEXT_ID = 'practice-next';
const PRACTICE_REVEAL_ID = 'practice-reveal';
const PRACTICE_DISCLAIMER = 'Practice votes never change a verdict.';

test.describe('judge practice flow', () => {
  test.skip(JUDGE_LINK === '', 'E2E_JUDGE_LINK is not set');

  test('a judge enters, makes one practice ballot and sees the reveal', async ({ page }) => {
    try {
      await page.goto(JUDGE_LINK);
    } catch {
      // Rethrow without the link, which would otherwise appear in the error text.
      throw new Error('Could not open the judge link');
    }

    await expect(page.getByTestId(JUDGE_DOOR_ID)).toBeVisible();
    await page.getByTestId(JUDGE_ENTER_ID).click();

    const practice = page.getByTestId(PRACTICE_SCREEN_ID);
    await expect(practice).toBeVisible();
    await expect(practice).toHaveAttribute('data-state', 'pair-ready');
    await expect(practice).toContainText(PRACTICE_DISCLAIMER);

    await page.getByTestId(PRACTICE_LEFT_ID).click();

    await expect(practice).toHaveAttribute('data-state', 'reveal-shown');
    await expect(page.getByTestId(PRACTICE_REVEAL_ID)).toBeVisible();
    await expect(page.getByTestId(PRACTICE_NEXT_ID)).toBeVisible();
    await expect(practice).toContainText(PRACTICE_DISCLAIMER);
  });
});
