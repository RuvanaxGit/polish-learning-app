import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { sql } from 'drizzle-orm';
import { createDatabaseClient } from '../../server/core/db/client';
import { lookupResponseSchema } from '../../shared/contracts/dictionary-api';
import { answerReviewResponseSchema, reviewQueueResponseSchema } from '../../shared/contracts/review';
import type { AnswerReviewRequest } from '../../shared/contracts/review';
import { saveVocabularyResponseSchema } from '../../shared/contracts/vocabulary';
import type { VocabularyItemResponse } from '../../shared/contracts/vocabulary';
import { assertConnectedToTestDatabase } from '../support/reset-database';
import { requireTestDatabaseUrl } from '../support/test-database';
import { dueBadge, newCardsToday, openAccountMenu } from './support/shell';
import { signInAsNewUser } from './support/session';

// Phase 4 step 4.9: the dashboard's review counts and search field (D-18,
// D-62, D-66, AC-6). Runs at desktop and mobile viewports. Fake LLM provider only (D-47): `psa` is a
// recorded fixture (`pies`, Russian `собака`). A due Review card is made by
// moving one card's due date into the past in the test database, so nothing
// waits on real time.

let origin = '';

test.beforeEach(async ({ page, baseURL }) => {
  origin = baseURL ?? '';
  await signInAsNewUser(page.request, origin);
});

const json = { 'content-type': 'application/json' };
const send = (request: APIRequestContext, method: 'POST' | 'PATCH', path: string, data: Record<string, unknown>) =>
  request.fetch(path, { method, headers: { ...json, origin }, data });

/** Saves `pies` and `psa` through the API, as the search page would. */
async function seedBoth(request: APIRequestContext): Promise<VocabularyItemResponse[]> {
  const lookup = lookupResponseSchema.parse(await (await send(request, 'POST', '/api/dictionary/lookup', { q: 'psa' })).json());
  const analysis = lookup.analyses.find(item => item.lexeme.lemma === 'pies' && item.translation !== null);
  if (!analysis?.translation) {
    throw new Error('pies analysis missing');
  }
  const response = await send(request, 'POST', '/api/vocabulary', {
    lexemeId: analysis.lexeme.id, wordFormId: analysis.wordFormId, mode: 'both', translation: analysis.translation.text, translationLanguage: 'ru', sourceQuery: 'psa',
  });
  expect(response.status()).toBe(201);
  return saveVocabularyResponseSchema.parse(await response.json()).items.map(saved => saved.item);
}

/** Answers the card of `itemId` with `rating`; returns its card id. */
async function answer(request: APIRequestContext, itemId: string, rating: AnswerReviewRequest['rating']): Promise<string> {
  const queue = reviewQueueResponseSchema.parse(await (await request.get('/api/review/queue')).json());
  const card = queue.cards.find(entry => entry.vocabularyItemId === itemId);
  if (!card) {
    throw new Error('card missing from the queue');
  }
  const response = await send(request, 'POST', '/api/review/answers', { clientReviewId: randomUUID(), cardId: card.cardId, expectedVersion: card.version, rating });
  expect(response.status()).toBe(200);
  answerReviewResponseSchema.parse(await response.json());
  return card.cardId;
}

/** Makes a scheduled card due now, on the live-checked test database only. */
async function makeDue(cardId: string): Promise<void> {
  const client = createDatabaseClient({ url: requireTestDatabaseUrl(), poolMax: 1 });
  try {
    await assertConnectedToTestDatabase(client.db);
    await client.db.execute(sql`UPDATE cards SET due_at = now() - interval '1 minute' WHERE id = ${cardId}`);
  }
  finally {
    await client.close();
  }
}

async function expectDashboardCounts(page: Page, due: number, learning: number, newRemaining: number) {
  await expect(page.getByTestId('dashboard-count-due')).toHaveText(String(due));
  await expect(page.getByTestId('dashboard-count-learning')).toHaveText(String(learning));
  await expect(page.getByTestId('dashboard-count-new')).toHaveText(String(newRemaining));
}

async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
}

test('a new user sees zero counts, the full allowance, and a link to review', async ({ page }) => {
  await page.goto('/');
  await expectDashboardCounts(page, 0, 0, 20);
  await expect(page.getByTestId('dashboard-count-new').locator('..')).toContainText('not the number of new words waiting');
  await expect(page.getByTestId('dashboard-nothing-due')).toBeVisible();
  await expect(page.getByTestId('dashboard-limit-reached')).toHaveCount(0);
  await expect(page.getByTestId('dashboard-start-review')).toHaveAttribute('href', '/review');
  await expectNoHorizontalOverflow(page);
  // D-18: the dashboard never sends the learner to review by itself.
  await expect(page).toHaveURL(/\/$/);
});

test('counts due, not-yet-due learning, and today\'s new allowance like the review page; archived items are not counted', async ({ page, isMobile }) => {
  const [pies, psa] = await seedBoth(page.request);
  if (!pies || !psa) {
    throw new Error('items missing');
  }
  // Easy makes a Review card due in days; moved into the past it is due now.
  await makeDue(await answer(page.request, pies.id, 4));
  // Again keeps a Learning card that is due in a minute, not now (AC-6).
  await answer(page.request, psa.id, 1);

  await page.goto('/');
  await expectDashboardCounts(page, 1, 1, 18);
  await expect(page.getByTestId('dashboard-nothing-due')).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  // The navigation shows the same numbers: one due, and two of twenty new cards used.
  await expect(dueBadge(page)).toContainText('1 due');
  if (isMobile) {
    await openAccountMenu(page, isMobile);
  }
  await expect(newCardsToday(page)).toContainText(/2\s*of 20 started/);
  if (isMobile) {
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await expectNoHorizontalOverflow(page);

  await page.getByTestId('dashboard-start-review').click();
  await expect(page).toHaveURL(/\/review$/);
  await expect(page.getByTestId('review-count-due')).toHaveText('1');
  await expect(page.getByTestId('review-count-learning')).toHaveText('1');
  await expect(page.getByTestId('review-count-new')).toHaveText('18');
  if (isMobile) {
    // The review session hides the navigation, and the badge with it.
    await expect(dueBadge(page)).toHaveCount(0);
  }
  else {
    await expect(dueBadge(page)).toContainText('1 due');
  }

  // An archived item's card is suspended and leaves every active count (D-62).
  expect((await send(page.request, 'PATCH', `/api/vocabulary/${psa.id}`, { archived: true })).status()).toBe(200);
  await page.goto('/');
  await expectDashboardCounts(page, 1, 0, 18);
  await expect(dueBadge(page)).toContainText('1 due');
});

test('a reached new-card limit shows the limit message', async ({ page }) => {
  await seedBoth(page.request);
  expect((await send(page.request, 'PATCH', '/api/settings', { dailyNewLimit: 0 })).status()).toBe(200);
  await page.goto('/');
  await expectDashboardCounts(page, 0, 0, 0);
  await expect(page.getByTestId('dashboard-limit-reached')).toContainText('new-card limit is reached');
  await expect(page.getByTestId('dashboard-start-review')).toBeVisible();
});

test('a failed load shows an error with a working retry', async ({ page }) => {
  // Set first, so the page does not report the browser's time zone, which loads the counts again.
  expect((await send(page.request, 'PATCH', '/api/settings', { timezone: 'Europe/Warsaw' })).status()).toBe(200);
  // Fails until the retry: `$fetch` itself retries a failed GET once.
  let fail = true;
  await page.route(url => url.pathname === '/api/review/queue', async (route) => {
    if (fail) {
      await route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x' } } });
      return;
    }
    await route.continue();
  });
  await page.goto('/');
  const error = page.getByTestId('dashboard-error');
  await expect(error).toContainText('Could not load your review counts.');
  fail = false;
  await error.getByRole('button', { name: 'Try again' }).click();
  await expectDashboardCounts(page, 0, 0, 20);
});

test('recently saved shows the newest active words, the total, and links to them', async ({ page }) => {
  await page.goto('/');
  const recent = page.getByTestId('recently-saved');
  await expect(recent.getByTestId('recently-saved-empty')).toContainText('No saved words yet.');
  await expect(recent.getByTestId('recently-saved-all')).toHaveCount(0);

  const [pies, psa] = await seedBoth(page.request);
  if (!pies || !psa) {
    throw new Error('items missing');
  }
  await page.goto('/');
  await expect(recent.getByTestId('recently-saved-total')).toHaveText('2 saved words');
  await expect(recent.getByTestId('recently-saved-item')).toHaveCount(2);
  await expect(recent.getByTestId('recently-saved-all')).toHaveAttribute('href', '/vocabulary');
  await expectNoHorizontalOverflow(page);
  const item = recent.getByTestId('recently-saved-item').filter({ hasText: 'pies' });
  await expect(item).toContainText('собака');
  await item.click();
  await expect(page).toHaveURL(new RegExp(`/vocabulary/${pies.id}$`));

  // Archived words are left out, as in the default vocabulary list.
  expect((await send(page.request, 'PATCH', `/api/vocabulary/${psa.id}`, { archived: true })).status()).toBe(200);
  await page.goto('/');
  await expect(recent.getByTestId('recently-saved-total')).toHaveText('1 saved word');
});

test('a failed load of the recent words has its own retry and leaves the counts alone', async ({ page }) => {
  let fail = true;
  const queries: string[] = [];
  await page.route(url => url.pathname === '/api/vocabulary', async (route) => {
    queries.push(new URL(route.request().url()).search);
    if (fail) {
      await route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x' } } });
      return;
    }
    await route.continue();
  });
  await page.goto('/');
  const error = page.getByTestId('recently-saved-error');
  await expect(error).toContainText('Could not load your vocabulary.');
  await expectDashboardCounts(page, 0, 0, 20);
  fail = false;
  await error.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByTestId('recently-saved-empty')).toBeVisible();
  // Only the few items it shows are requested.
  expect(new Set(queries)).toEqual(new Set(['?sort=added&limit=3']));
});

test('the greeting shows today\'s date in the learner\'s time zone', async ({ page }) => {
  // 26 hours apart, so their dates always differ.
  for (const timezone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
    expect((await send(page.request, 'PATCH', '/api/settings', { timezone })).status()).toBe(200);
    await page.goto('/');
    const day = new Intl.DateTimeFormat('en', { day: 'numeric', timeZone: timezone }).format(new Date());
    await expect(page.getByTestId('dashboard-date')).toHaveText(new RegExp(`^[A-Z][a-z]+day, ${day} [A-Z][a-z]+$`));
  }
});

test('the search field opens the search page with the query', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('dashboard-search-submit').click();
  await expect(page.getByTestId('dashboard-search-form')).toContainText('Type a word or phrase.');
  await expect(page).toHaveURL(/\/$/);

  await page.getByTestId('dashboard-search-input').fill('  psa ');
  await page.getByTestId('dashboard-search-input').press('Enter');
  await expect(page).toHaveURL(/\/search\?q=psa$/);
  await expect(page.getByTestId('search-input')).toHaveValue('psa');
  await expect(page.getByTestId('search-results-for')).toContainText('psa');
});
