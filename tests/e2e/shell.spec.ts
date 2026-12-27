import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { dueBadge, newCardsToday, openAccountMenu } from './support/shell';
import { signInAsNewUser } from './support/session';

// The app shell (UI alignment step U.2, D-30): sidebar on desktop, top bar menu
// and tab bar on mobile, quick search, and the shared review counts. The due
// badge is checked against real cards in dashboard.spec.ts.

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsNewUser(page.request, baseURL ?? '');
});

/** Records the review queue GETs the page makes. */
function trackQueueRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/review/queue') {
      urls.push(url.search);
    }
  });
  return urls;
}

test('shows one navigation for the viewport and marks the current section', async ({ page, isMobile }) => {
  await page.goto('/');
  await expect(page.getByTestId('sidebar')).toBeVisible({ visible: !isMobile });
  await expect(page.getByTestId('mobile-nav')).toBeVisible({ visible: isMobile });

  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(nav).toHaveCount(1);
  await expect(nav.getByRole('link')).toHaveText(isMobile
    ? ['Dashboard', 'Search', 'Saved', 'Review']
    : ['Dashboard', 'Word search', 'My vocabulary', 'Review']);
  await expect(nav.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');

  const vocabulary = nav.getByRole('link', { name: isMobile ? 'Saved' : 'My vocabulary' });
  await vocabulary.click();
  await expect(page).toHaveURL(/\/vocabulary$/);
  await expect(vocabulary).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current');
  // Nothing is due, so there is no badge.
  await expect(dueBadge(page)).toHaveCount(0);
});

test('Settings is reachable, and a saved new-card limit updates "New cards today"', async ({ page, isMobile }) => {
  await page.goto('/');
  if (isMobile) {
    await openAccountMenu(page, isMobile);
    await expect(newCardsToday(page)).toContainText('of 20 started');
    await page.getByRole('dialog').getByRole('link', { name: 'Settings' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  else {
    await expect(newCardsToday(page)).toContainText('of 20 started');
    await page.getByTestId('sidebar').getByRole('link', { name: 'Settings' }).click();
  }
  await expect(page).toHaveURL(/\/settings$/);

  await expect(page.getByTestId('save-settings')).toBeEnabled();
  const input = page.getByLabel('New cards per day');
  await input.fill('5');
  await input.blur();
  await page.getByTestId('save-settings').click();
  await expect(page.getByText('Settings saved').first()).toBeVisible();
  if (isMobile) {
    await openAccountMenu(page, isMobile);
  }
  await expect(newCardsToday(page)).toContainText(/0\s*of 5 started/);
});

test('quick search opens the search page with the cursor in the field', async ({ page, isMobile }) => {
  await page.goto('/vocabulary');
  await expect(page.getByTestId(isMobile ? 'mobile-menu' : 'quick-search')).toBeEnabled();
  await page.keyboard.press('Control+KeyK');
  await expect(page).toHaveURL(/\/search$/);
  const input = page.getByTestId('search-input');
  await expect(input).toBeFocused();

  // Again on the search page itself.
  await input.blur();
  if (isMobile) {
    await expect(page.getByTestId('quick-search')).toBeHidden();
    await page.keyboard.press('Control+KeyK');
  }
  else {
    await page.getByTestId('quick-search').click();
  }
  await expect(input).toBeFocused();
});

test('the review page hides the shell on mobile, and "End review" brings it back', async ({ page, isMobile }) => {
  await page.goto('/review');
  await expect(page.getByTestId('review-empty')).toBeVisible();
  await expect(page.getByTestId('sidebar')).toBeVisible({ visible: !isMobile });
  await expect(page.getByTestId('mobile-menu')).toBeHidden();
  await expect(page.getByTestId('mobile-nav')).toBeHidden();

  await page.getByTestId('review-end').click();
  await expect(page.getByTestId('greeting')).toBeVisible();
  await expect(page.getByTestId('mobile-menu')).toBeVisible({ visible: isMobile });
  await expect(page.getByTestId('mobile-nav')).toBeVisible({ visible: isMobile });
});

test('the review page loads its queue once, and leaving it refreshes the counts', async ({ page, baseURL }) => {
  // Set first, so the page does not report the browser's time zone, which refreshes the counts.
  const saved = await page.request.patch('/api/settings', { headers: { origin: baseURL ?? '' }, data: { timezone: 'Europe/Warsaw' } });
  expect(saved.status()).toBe(200);

  const requests = trackQueueRequests(page);
  await page.goto('/review');
  await expect(page.getByTestId('review-count-new')).toHaveText('20');
  await page.waitForLoadState('networkidle');
  expect(requests).toEqual(['']);

  await page.getByTestId('review-end').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('dashboard-count-new')).toHaveText('20');
  await expect.poll(() => requests).toEqual(['', '?limit=0']);
});

test.describe('at 360 px', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('the shell and its menu fit without horizontal scrolling', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('mobile-menu').click();
    await expect(newCardsToday(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  });
});
