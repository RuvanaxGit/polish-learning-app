import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { signInAsNewUser } from './support/session';
import { nextUtcMidnight, uniqueWord } from './support/words';

// Phase 3 step 3.8: search, results, details, reports, usage (US-03, US-04,
// US-05, US-12). Runs at desktop and mobile viewports (plus a 360 px group).
// The web server uses the guarded fake provider only (D-47): recorded fixtures
// for psa, mam, zolw, hund, zamek, mógłbym; "[fake] …" placeholders otherwise.

let origin = '';

test.beforeEach(async ({ page, baseURL }) => {
  origin = baseURL ?? '';
  await signInAsNewUser(page.request, origin);
});

const json = { 'content-type': 'application/json' };

/** Records the lookup POSTs the page makes. */
function trackLookups(page: Page): string[] {
  const bodies: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/dictionary/lookup') {
      bodies.push(request.postData() ?? '');
    }
  });
  return bodies;
}

async function waitForSearchReady(page: Page) {
  // The submit button is disabled until hydration (D-35).
  await expect(page.getByTestId('search-submit')).toBeEnabled();
}

const resultCard = (page: Page, lemma: string) =>
  page.getByTestId('search-result').filter({ has: page.getByRole('heading', { level: 2, name: lemma, exact: true }) });

async function expectNoHorizontalOverflow(page: Page) {
  const overflows = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflows).toBe(false);
}

/** The forms are in a closed section (Figma); opens it like a user. */
async function openForms(page: Page) {
  await expect(page.getByTestId('paradigm')).toBeHidden();
  await page.getByRole('heading', { level: 2, name: 'Grammatical forms' }).click();
  await expect(page.getByTestId('paradigm')).toBeVisible();
}

async function apiLookup(request: APIRequestContext, q: string) {
  const response = await request.post('/api/dictionary/lookup', { headers: { ...json, origin }, data: { q } });
  expect(response.status()).toBe(200);
}

test.describe('search', () => {
  test('a direct search URL shows the analyses with one request, and the nav marks Search', async ({ page, isMobile }) => {
    const lookups = trackLookups(page);
    await page.goto('/search?q=psa');

    const card = resultCard(page, 'pies');
    await expect(card).toBeVisible();
    await expect(card.getByRole('heading', { name: 'pies' })).toHaveAttribute('lang', 'pl');
    await expect(card.getByTestId('result-pos').getByRole('listitem')).toHaveText(['noun', 'masculine animate']);
    await expect(card.getByTestId('result-translation')).toHaveText('собака');
    await expect(card.getByTestId('result-translation')).toHaveAttribute('lang', 'ru');
    await expect(card.getByTestId('ai-label')).toContainText('AI-generated');
    // Both readings of "psa" in one card.
    await expect(card.getByTestId('result-reading')).toHaveCount(2);
    await expect(card.getByTestId('result-reading').first()).toContainText('genitive');
    await expect(card.getByTestId('result-reading').nth(1)).toContainText('accusative');
    await expect(card.getByTestId('result-searched')).toHaveText('psa');
    await expect(card).toContainText('from the lemma pies');
    await expect(page.getByTestId('search-form-found')).toHaveText('Inflected form found');
    await expect(page.getByTestId('search-input')).toHaveValue('psa');
    await expect(page.getByRole('navigation').getByRole('link', { name: isMobile ? 'Search' : 'Word search', exact: true })).toHaveAttribute('aria-current', 'page');

    // Saving is built (step 4.7, covered in vocabulary.spec.ts); audio and confidence are not rendered (D-20, D-48).
    await expect(card.getByTestId('save-submit')).toHaveText('Save lemma');
    await expect(page.getByRole('button', { name: /audio|listen|pronounc/i })).toHaveCount(0);
    await expect(page.getByText(/confidence/i)).toHaveCount(0);

    await page.waitForLoadState('networkidle');
    expect(lookups).toEqual([JSON.stringify({ q: 'psa' })]);
    await expectNoHorizontalOverflow(page);
  });

  test('submitting updates the URL, lists every analysis, and back navigation restores the earlier search', async ({ page }) => {
    await page.goto('/search');
    await expect(page.getByTestId('search-idle')).toBeVisible();
    await waitForSearchReady(page);

    await page.getByTestId('search-input').fill('  mam ');
    await page.getByTestId('search-submit').click();
    await expect(page).toHaveURL(/\/search\?q=mam$/);
    await expect(resultCard(page, 'mieć')).toBeVisible();
    await expect(resultCard(page, 'mama')).toBeVisible();
    await expect(resultCard(page, 'mieć').getByTestId('result-pos').getByRole('listitem')).toHaveText(['verb', 'imperfective']);

    await page.getByTestId('search-input').fill('psa');
    await page.getByTestId('search-input').press('Enter');
    await expect(resultCard(page, 'pies')).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/search\?q=mam$/);
    await expect(page.getByTestId('search-input')).toHaveValue('mam');
    await expect(resultCard(page, 'mieć')).toBeVisible();
  });

  test('submitting the same search again while it is in flight sends no second request', async ({ page }) => {
    const lookups = trackLookups(page);
    let release: () => void = () => {};
    const held = new Promise<void>((done) => {
      release = done;
    });
    await page.route('**/api/dictionary/lookup', async (route) => {
      await held;
      await route.continue();
    });
    await page.goto('/search');
    await waitForSearchReady(page);

    const input = page.getByTestId('search-input');
    await input.fill('mam');
    await input.press('Enter');
    await expect(page.getByTestId('search-loading')).toBeVisible();
    // Again by keyboard, and through the form itself (bypasses the disabled button).
    await input.press('Enter');
    await page.getByTestId('search-form').evaluate(form => (form as HTMLFormElement).requestSubmit());
    release();

    await expect(resultCard(page, 'mieć')).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(lookups).toEqual([JSON.stringify({ q: 'mam' })]);
  });

  test('rejects empty and too-long input before sending anything', async ({ page }) => {
    const lookups = trackLookups(page);
    await page.goto('/search');
    await waitForSearchReady(page);

    await page.getByTestId('search-input').fill('   ');
    await page.getByTestId('search-submit').click();
    await expect(page.getByText('Type a word or phrase.')).toBeVisible();

    await page.getByTestId('search-input').fill('a'.repeat(101));
    await page.getByTestId('search-submit').click();
    await expect(page.getByText('Use at most 100 characters.')).toBeVisible();
    await expect(page).toHaveURL(/\/search$/);
    expect(lookups).toEqual([]);
  });

  test('shows helpful no-result states', async ({ page }) => {
    await page.goto('/search?q=hund');
    await expect(page.getByTestId('search-no-result')).toContainText('No results for');
    await expect(page.getByTestId('search-no-result')).toContainText('doesn\'t look like a Polish word');

    await page.goto('/search?q=12345');
    await expect(page.getByTestId('search-no-result')).toBeVisible();
  });

  test('offers a suggestion without replacing the input until it is chosen', async ({ page }) => {
    await page.goto('/search?q=zolw');
    const suggestion = page.getByTestId('search-suggestion-link');
    await expect(suggestion).toHaveText('żółw');
    await expect(suggestion).toHaveAttribute('lang', 'pl');
    await expect(page.getByTestId('search-input')).toHaveValue('zolw');
    // A misspelling is not called an inflected form.
    await expect(page.getByTestId('search-form-found')).toHaveCount(0);

    await suggestion.click();
    await expect(page).toHaveURL(/\/search\?q=%C5%BC%C3%B3%C5%82w$/);
    await expect(page.getByTestId('search-input')).toHaveValue('żółw');
    await expect(page.getByTestId('search-result').first()).toBeVisible();
  });

  test('shows the provider-failure and unavailable states, and retries only when asked', async ({ page }) => {
    const lookups = trackLookups(page);
    await page.route('**/api/dictionary/lookup', route => route.fulfill({ status: 502, json: { error: { code: 'llm_failed', message: 'The AI request failed. Please try again.' } } }));
    await page.goto('/search?q=psa');
    const alert = page.getByTestId('llm-alert');
    await expect(alert).toHaveAttribute('data-kind', 'failed');
    await page.waitForLoadState('networkidle');
    expect(lookups).toHaveLength(1);

    await page.unroute('**/api/dictionary/lookup');
    await alert.getByRole('button', { name: 'Try again' }).click();
    await expect(resultCard(page, 'pies')).toBeVisible();
    expect(lookups).toHaveLength(2);

    await page.route('**/api/dictionary/lookup', route => route.fulfill({ status: 503, json: { error: { code: 'llm_unavailable', message: 'AI features are temporarily unavailable' } } }));
    await page.goto('/search?q=mam');
    await expect(page.getByTestId('llm-alert')).toHaveAttribute('data-kind', 'unavailable');
    await expect(page.getByTestId('llm-alert')).toContainText('temporarily unavailable');
    await expect(page.getByTestId('llm-alert').getByRole('button', { name: 'Try again' })).toHaveCount(0);
  });

  test('keeps analyses when translations are unavailable, then shows the quota message', async ({ page, playwright, baseURL }) => {
    test.setTimeout(120_000);
    // Another user stores a word with a Russian translation.
    const word = uniqueWord();
    const author = await playwright.request.newContext({ baseURL });
    await signInAsNewUser(author, origin);
    await apiLookup(author, word);
    await author.dispose();

    // This user reads Ukrainian and spends the daily lookup limit (30; the count cap binds first with the fake provider).
    const patched = await page.request.patch('/api/settings', { headers: { ...json, origin }, data: { translationLanguage: 'uk' } });
    expect(patched.status()).toBe(200);
    for (let index = 0; index < 30; index++) {
      await apiLookup(page.request, uniqueWord());
    }

    await page.goto(`/search?q=${word}`);
    await expect(page.getByTestId('search-result')).toHaveCount(1);
    await expect(page.getByTestId('result-no-translation')).toBeVisible();
    await expect(page.getByTestId('translations-unavailable')).toContainText('daily lookup limit is reached');

    await waitForSearchReady(page);
    await page.getByTestId('search-input').fill(uniqueWord());
    await page.getByTestId('search-submit').click();
    const alert = page.getByTestId('llm-alert');
    await expect(alert).toHaveAttribute('data-kind', 'quota');
    await expect(alert).toContainText('today\'s lookup limit');
    await expect(alert).toContainText('resets at');

    await page.goto('/settings');
    await expect(page.getByTestId('usage-lookups').getByTestId('usage-count')).toHaveText('30 / 30');
    await expect(page.getByTestId('usage-lookups').getByTestId('usage-status')).toHaveText('Limit reached');
    await expect(page.getByTestId('usage-details').getByTestId('usage-status')).toHaveCount(0);
  });
});

test.describe('details', () => {
  test('opens from a result and shows meanings, examples, and the declension table', async ({ page }) => {
    await page.goto('/search?q=zamek');
    await resultCard(page, 'zamek').getByTestId('result-details').click();

    await expect(page).toHaveURL(/\/dictionary\/[0-9a-f-]{36}$/);
    await expect(page.getByTestId('details-lemma')).toHaveText('zamek');
    await expect(page.getByTestId('details-lemma')).toHaveAttribute('lang', 'pl');
    await expect(page.getByTestId('details-language')).toHaveText('Translations in Russian');
    expect(await page.getByTestId('meaning').count()).toBeGreaterThanOrEqual(2);
    expect(await page.getByTestId('example').count()).toBeGreaterThanOrEqual(4);
    await expect(page.getByTestId('example').first().locator('[lang="pl"]')).toBeVisible();
    await expect(page.getByTestId('details-translation')).toContainText('замок');
    await openForms(page);
    const table = page.getByTestId('paradigm-table');
    await expect(table).toHaveCount(1);
    await expect(table.getByRole('rowheader', { name: 'genitive' })).toBeVisible();
    await expect(table.getByRole('columnheader', { name: 'Plural' })).toBeVisible();
    await expect(page.getByTestId('ai-label')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Back to the same results.
    await page.getByTestId('details-back').click();
    await expect(page).toHaveURL(/\/search\?q=zamek$/);
  });

  test('shows the verb tables, including the derived conditional', async ({ page }) => {
    await page.goto('/search?q=m%C3%B3g%C5%82bym');
    await resultCard(page, 'móc').getByTestId('result-details').click();
    await expect(page.getByTestId('details-lemma')).toHaveText('móc');
    await openForms(page);
    for (const heading of ['Present tense', 'Past tense', 'Conditional', 'Imperative']) {
      await expect(page.getByRole('heading', { level: 3, name: heading })).toBeVisible();
    }
    await expect(page.getByTestId('paradigm')).toContainText('mógłby');
    await expectNoHorizontalOverflow(page);
  });

  test('handles unknown lexemes, quota, and provider errors', async ({ page }) => {
    await page.goto(`/dictionary/${randomUUID()}`);
    await expect(page.getByTestId('details-not-found')).toBeVisible();

    await page.goto('/dictionary/not-a-uuid');
    await expect(page.getByTestId('details-not-found')).toBeVisible();

    await page.route('**/api/dictionary/details', route => route.fulfill({
      status: 429,
      json: { error: { code: 'quota_exceeded', message: 'Daily limit reached', resetsAt: nextUtcMidnight() } },
    }));
    await page.goto(`/dictionary/${randomUUID()}`);
    await expect(page.getByTestId('llm-alert')).toHaveAttribute('data-kind', 'quota');
    await expect(page.getByTestId('llm-alert')).toContainText('today\'s details limit');

    await page.route('**/api/dictionary/details', route => route.fulfill({ status: 502, json: { error: { code: 'llm_failed', message: 'failed' } } }));
    await page.goto(`/dictionary/${randomUUID()}`);
    await expect(page.getByTestId('llm-alert')).toHaveAttribute('data-kind', 'failed');
  });
});

test.describe('reports', () => {
  test('reports a translation once, with an optional reason', async ({ page }) => {
    await page.goto('/search?q=psa');
    const card = resultCard(page, 'pies');
    await card.getByTestId('report-open').click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('radio', { name: /The translation/ }).check();
    await dialog.getByTestId('report-reason').fill('Too general');
    await dialog.getByTestId('report-send').click();

    await expect(dialog).toBeHidden();
    await expect(page.getByText('Thank you. Your report was sent.').first()).toBeVisible();

    // The report exists: sending it again returns the open report (200), not a new one.
    const lexemeId = await card.getByTestId('result-details').getAttribute('href').then(href => href?.split('/').pop() ?? '');
    const again = await page.request.post('/api/dictionary/reports', { headers: { ...json, origin }, data: { targetType: 'translation', targetId: `${lexemeId}:ru` } });
    expect(again.status()).toBe(200);

    // The same target can't be sent twice from the page.
    await card.getByTestId('report-open').click();
    await expect(dialog.getByRole('radio', { name: /The translation/ })).toBeDisabled();
  });

  test('reports a details entry from the details page', async ({ page }) => {
    await page.goto('/search?q=psa');
    await resultCard(page, 'pies').getByTestId('result-details').click();
    await expect(page.getByTestId('details-lemma')).toHaveText('pies');

    await page.getByTestId('report-open').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /These details/ }).check();
    await dialog.getByTestId('report-send').click();
    await expect(page.getByText('Thank you. Your report was sent.').first()).toBeVisible();
  });
});

test.describe('usage', () => {
  test('settings shows today\'s lookups and details against the limits', async ({ page }) => {
    await page.goto('/settings');
    const card = page.getByTestId('usage-card');
    await expect(card.getByRole('heading', { name: 'Today\'s AI usage' })).toBeVisible();
    await expect(page.getByTestId('usage-lookups').getByTestId('usage-count')).toHaveText('0 / 30');
    await expect(page.getByTestId('usage-details').getByTestId('usage-count')).toHaveText('0 / 10');
    await expect(page.getByTestId('usage-resets')).toContainText('Limits reset at');
    await expect(card).not.toContainText('$');

    await apiLookup(page.request, uniqueWord());
    await page.reload();
    await expect(page.getByTestId('usage-lookups').getByTestId('usage-count')).toHaveText('1 / 30');
  });
});

test.describe('at 360 px', () => {
  test.use({ viewport: { width: 360, height: 780 } });

  test('search, details, and settings fit without horizontal scrolling', async ({ page }) => {
    await page.goto('/search?q=mam');
    await expect(resultCard(page, 'mieć')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await resultCard(page, 'mieć').getByTestId('result-details').click();
    await openForms(page);
    await expectNoHorizontalOverflow(page);

    await page.goto('/settings');
    await expect(page.getByTestId('usage-lookups')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
