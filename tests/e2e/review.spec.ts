import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { lookupResponseSchema } from '../../shared/contracts/dictionary-api';
import { answerReviewRequestSchema, answerReviewResponseSchema, reviewQueueResponseSchema } from '../../shared/contracts/review';
import type { AnswerReviewRequest } from '../../shared/contracts/review';
import { saveVocabularyResponseSchema, vocabularyItemDetailResponseSchema } from '../../shared/contracts/vocabulary';
import type { SaveVocabularyRequest, VocabularyItemResponse } from '../../shared/contracts/vocabulary';
import { signInAsNewUser } from './support/session';

// Phase 4 step 4.8: the review screen (US-08, D-55, plan 5.C). Runs at desktop
// and mobile viewports. Only New cards are reviewed: they are due at once, so
// no due date has to be seeded and nothing waits on real time. The answer
// contract itself is covered by vocabulary-review-api.spec.ts. Fake LLM
// provider only (D-47): `psa` is a recorded fixture (`pies`, Russian `собака`).

let origin = '';

test.beforeEach(async ({ page, baseURL }) => {
  origin = baseURL ?? '';
  await signInAsNewUser(page.request, origin);
});

const json = { 'content-type': 'application/json' };
const send = (request: APIRequestContext, method: 'POST' | 'PATCH', path: string, data: Record<string, unknown>) =>
  request.fetch(path, { method, headers: { ...json, origin }, data });

/** Saves `pies` and/or `psa` through the API, as the search page would. */
async function seed(request: APIRequestContext, mode: SaveVocabularyRequest['mode']): Promise<VocabularyItemResponse[]> {
  const lookup = lookupResponseSchema.parse(await (await send(request, 'POST', '/api/dictionary/lookup', { q: 'psa' })).json());
  const analysis = lookup.analyses.find(item => item.lexeme.lemma === 'pies' && item.translation !== null);
  if (!analysis?.translation) {
    throw new Error('pies analysis missing');
  }
  const response = await send(request, 'POST', '/api/vocabulary', {
    lexemeId: analysis.lexeme.id, wordFormId: analysis.wordFormId, mode, translation: analysis.translation.text, translationLanguage: 'ru', sourceQuery: 'psa',
  });
  expect(response.status()).toBe(201);
  return saveVocabularyResponseSchema.parse(await response.json()).items.map(saved => saved.item);
}

async function reviewCount(request: APIRequestContext, itemId: string): Promise<number> {
  return vocabularyItemDetailResponseSchema.parse(await (await request.get(`/api/vocabulary/${itemId}`)).json()).reviews.length;
}

/** Every answer the page sends, as parsed request bodies. */
function recordAnswers(page: Page): AnswerReviewRequest[] {
  const bodies: AnswerReviewRequest[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/review/answers') && request.method() === 'POST') {
      bodies.push(answerReviewRequestSchema.parse(request.postDataJSON()));
    }
  });
  return bodies;
}

async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
}

test('reviews a lemma and a form card with the keyboard and by tapping, then shows "All done for now"', async ({ page, isMobile }) => {
  await seed(page.request, 'both');
  const answers = recordAnswers(page);
  await page.goto('/review');
  if (isMobile) {
    // The session has the whole screen (Figma); "End review" leads out of it.
    await expect(page.getByRole('navigation')).toHaveCount(0);
  }
  else {
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Review' })).toHaveAttribute('aria-current', 'page');
  }
  await expect(page.getByTestId('review-count-new')).toHaveText('20');
  await expect(page.getByTestId('review-back')).toHaveCount(0);

  const seen: string[] = [];
  for (const [index, useKeyboard] of [true, false].entries()) {
    const front = page.getByTestId('review-front');
    await expect(front).toHaveText(/^(pies|psa)$/);
    const text = (await front.textContent())?.trim() ?? '';
    expect(seen).not.toContain(text);
    seen.push(text);
    if (text === 'psa') {
      await expect(page.getByTestId('review-lemma')).toHaveText('form of pies');
    }
    else {
      await expect(page.getByTestId('review-lemma')).toHaveCount(0);
    }
    await expect(page.getByTestId('review-ratings')).toHaveCount(0);

    if (useKeyboard) {
      // Rating keys do nothing before the answer is shown.
      await page.keyboard.press('3');
      await page.keyboard.press('Space');
    }
    else {
      await page.getByTestId('review-reveal').click();
    }
    await expect(page.getByTestId('review-translation')).toHaveText('собака');
    // Saved in the current language: no badge.
    await expect(page.getByTestId('review-language-badge')).toHaveCount(0);
    await expect(page.getByTestId('grammar-tags')).toHaveCount(text === 'psa' ? 2 : 0);
    // Server previews for a New card: steps 1m and 10m (D-52).
    await expect(page.getByTestId('review-rate-1').getByTestId('review-interval')).toHaveText('1m');
    await expect(page.getByTestId('review-rate-3').getByTestId('review-interval')).toHaveText('10m');
    await expect(page.getByTestId('review-rate-4').getByTestId('review-interval')).toHaveText(/^\d+d$/);
    // All ratings in reach without scrolling.
    await expect(page.getByTestId('review-rate-4')).toBeInViewport({ ratio: 1 });
    await expectNoHorizontalOverflow(page);

    if (useKeyboard) {
      await page.keyboard.press('3');
    }
    else {
      await page.getByTestId('review-rate-3').click();
    }
    await expect.poll(() => answers.length).toBe(index + 1);
    if (index === 0) {
      await expect(front).not.toHaveText(text);
    }
  }

  expect(seen.toSorted()).toEqual(['pies', 'psa']);
  expect(answers.map(answer => answer.rating)).toEqual([3, 3]);
  expect(new Set(answers.map(answer => answer.clientReviewId)).size).toBe(2);
  const done = page.getByTestId('review-done');
  await expect(done).toContainText('All done for now');
  await expect(page.getByTestId('review-next-due')).toHaveText(/^Next card due:\s+(In (9|10) minutes|Tomorrow)$/);
  await expect(page.getByTestId('review-count-learning')).toHaveText('2');
  await expect(page.getByTestId('review-count-new')).toHaveText('18');
  await expect(done.getByRole('link', { name: 'Search for a word' })).toHaveAttribute('href', '/search');
});

test('a double tap sends one answer; a lost response is sent again with the same id and recorded once', async ({ page }) => {
  const [item] = await seed(page.request, 'lemma');
  if (!item) {
    throw new Error('item missing');
  }
  const answers = recordAnswers(page);
  let lose = true;
  await page.route('**/api/review/answers', async (route) => {
    if (lose) {
      lose = false;
      // The server records the answer, but the browser never sees the response.
      await route.fetch();
      await route.abort('connectionreset');
      return;
    }
    await route.continue();
  });

  await page.goto('/review');
  await page.getByTestId('review-reveal').click();
  await page.getByTestId('review-rate-3').dblclick();
  await expect(page.getByTestId('review-answer-failed')).toBeVisible();
  expect(answers).toHaveLength(1);
  // The card stays on screen until the server confirms.
  await expect(page.getByTestId('review-front')).toHaveText('pies');

  await page.getByTestId('review-answer-failed').getByRole('button', { name: 'Send again' }).click();
  await expect(page.getByTestId('review-done')).toBeVisible();
  expect(answers).toHaveLength(2);
  expect(answers[1]).toEqual(answers[0]);
  expect(await reviewCount(page.request, item.id)).toBe(1);
});

test('an answer from a stale second tab is refused and that tab shows the current queue', async ({ page, context }) => {
  const [item] = await seed(page.request, 'lemma');
  if (!item) {
    throw new Error('item missing');
  }
  const other = await context.newPage();
  await page.goto('/review');
  await other.goto('/review');
  await page.getByTestId('review-reveal').click();
  await other.getByTestId('review-reveal').click();

  await page.getByTestId('review-rate-3').click();
  await expect(page.getByTestId('review-done')).toBeVisible();

  await other.getByTestId('review-rate-4').click();
  await expect(other.getByTestId('review-notice')).toContainText('This card was changed elsewhere');
  await expect(other.getByTestId('review-done')).toBeVisible();
  await expect(other.getByTestId('review-count-learning')).toHaveText('1');
  expect(await reviewCount(page.request, item.id)).toBe(1);
});

test('drops a card entry older than the version already answered', async ({ page }) => {
  await seed(page.request, 'lemma');
  const initial = reviewQueueResponseSchema.parse(await (await page.request.get('/api/review/queue')).json());
  const stale = initial.cards[0];
  if (!stale) {
    throw new Error('card missing');
  }
  // The answer's queue comes back with the card at its pre-answer version, as an out-of-date response would.
  await page.route('**/api/review/answers', async (route) => {
    const body = answerReviewResponseSchema.parse(await (await route.fetch()).json());
    await route.fulfill({ json: { ...body, queue: body.queue && { ...body.queue, cards: [stale] } } });
  });

  await page.goto('/review');
  await page.getByTestId('review-reveal').click();
  await page.getByTestId('review-rate-3').click();
  await expect(page.getByTestId('review-done')).toBeVisible();
  await expect(page.getByTestId('review-card')).toHaveCount(0);
});

test('shows the empty state without saved words, and the limit message when no new card is left today', async ({ page }) => {
  await page.goto('/review');
  const empty = page.getByTestId('review-empty');
  await expect(empty).toContainText('Nothing to review');
  await expect(empty.getByRole('link', { name: 'Search for a word' })).toBeVisible();
  await expect(page.getByTestId('review-limit-reached')).toHaveCount(0);

  expect((await send(page.request, 'PATCH', '/api/settings', { dailyNewLimit: 0 })).status()).toBe(200);
  await seed(page.request, 'lemma');
  await page.reload();
  await expect(page.getByTestId('review-done')).toContainText('All done for now');
  await expect(page.getByTestId('review-limit-reached')).toHaveText('Today\'s new-card limit is reached. You can change it in Settings.');
  await expect(page.getByTestId('review-next-due')).toHaveCount(0);
  await expect(page.getByTestId('review-count-new')).toHaveText('0');
});
