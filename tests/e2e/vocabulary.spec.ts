import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { lookupResponseSchema } from '../../shared/contracts/dictionary-api';
import { saveVocabularyResponseSchema } from '../../shared/contracts/vocabulary';
import type { SaveVocabularyRequest, VocabularyItemResponse } from '../../shared/contracts/vocabulary';
import { signInAsNewUser } from './support/session';

// Phase 4 step 4.7: saving from search, My vocabulary, and the item page
// (US-06, US-07, US-11, US-14). Runs at desktop and mobile viewports, plus a
// 360 px check. The HTTP contracts are covered by vocabulary-review-api.spec.ts;
// this spec checks the screens. Fake LLM provider only (D-47): `psa` is a
// recorded fixture (genitive and accusative of `pies`, Russian `собака`).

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

const resultCard = (page: Page, lemma: string) =>
  page.getByTestId('search-result').filter({ has: page.getByRole('heading', { level: 2, name: lemma, exact: true }) });

async function chooseOption(page: Page, testId: string, option: string) {
  await page.getByTestId(testId).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
}

test('saves the searched form with an edited translation, then both, and says what already existed', async ({ page }) => {
  await page.goto('/search?q=psa');
  const card = resultCard(page, 'pies');
  const save = card.getByTestId('save-word');
  await expect(save.getByTestId('save-submit')).toBeEnabled();
  await expect(save.getByTestId('save-translation')).toHaveValue('собака');

  await save.getByText('Save inflected form', { exact: true }).click();
  await save.getByTestId('save-translation').fill('пёс');
  await save.getByTestId('save-submit').click();
  await expect(save.getByTestId('save-outcome-item')).toHaveText([/^Saved “psa”\.\s*Open$/]);

  await save.getByText('Save both', { exact: true }).click();
  await expect(save.getByTestId('save-submit')).toHaveText('Save both');
  await save.getByTestId('save-translation').fill('собака');
  await save.getByTestId('save-submit').click();
  // Lemma first; the form already existed and is unchanged.
  await expect(save.getByTestId('save-outcome-item')).toHaveText([/^Saved “pies”\./, /^“psa” is already in your vocabulary\./]);

  await save.getByTestId('save-outcome-item').first().getByRole('link', { name: 'Open' }).click();
  await expect(page).toHaveURL(/\/vocabulary\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('item-front')).toHaveText('pies');
  await expect(page.getByTestId('item-translation-source')).toHaveText('AI-generated');
});

test('lists saved words with filters in the URL, and opens an item and comes back', async ({ page, isMobile }) => {
  await seed(page.request, 'both');
  const mismatches: string[] = [];
  page.on('console', (message) => {
    if (/hydration/i.test(message.text())) {
      mismatches.push(message.text());
    }
  });
  await page.goto('/vocabulary');
  await expect(page.getByTestId('vocabulary-count')).toHaveText('2 saved words');
  expect(mismatches).toEqual([]);
  await expect(page.getByRole('navigation').getByRole('link', { name: isMobile ? 'Saved' : 'My vocabulary' })).toHaveAttribute('aria-current', 'page');
  const links = page.getByTestId('vocabulary-row-link');
  // Newest first; both were saved in one request, so check the set.
  await expect(links).toHaveCount(2);
  await expect(page.getByTestId('card-state').first()).toHaveText('New');
  await expect(page.getByTestId('vocabulary-row-due').first()).toHaveText('Not reviewed yet');

  await chooseOption(page, 'vocabulary-sort', 'Sort: Alphabetical');
  await expect(page).toHaveURL(/sort=alphabetical/);
  await expect(links).toHaveText(['pies', 'psa']);

  await chooseOption(page, 'vocabulary-kind', 'Forms');
  await expect(page).toHaveURL(/kind=form/);
  await expect(links).toHaveText(['psa']);

  await page.getByTestId('vocabulary-search').fill('nothing-like-this');
  await expect(page.getByTestId('vocabulary-empty')).toContainText('No saved words match these filters.');
  await page.getByTestId('vocabulary-clear-filters').click();
  await expect(links).toHaveText(['pies', 'psa']);

  await chooseOption(page, 'vocabulary-kind', 'Forms');
  await links.first().click();
  await expect(page.getByTestId('item-front')).toHaveText('psa');
  await expect(page.getByTestId('item-lemma')).toHaveText('pies');
  await page.getByTestId('item-back').click();
  await expect(page).toHaveURL(/\/vocabulary\?.*kind=form/);
  await expect(links).toHaveText(['psa']);
});

test('shows rows on desktop and cards on mobile, and deletes from the list without opening the item', async ({ page, isMobile }) => {
  await seed(page.request, 'both');
  await page.goto('/vocabulary?sort=alphabetical');
  const rows = page.getByTestId('vocabulary-row');
  await expect(rows).toHaveCount(2);
  // One set of elements for both layouts; the column header belongs to the rows.
  await expect(page.getByTestId('vocabulary-table-header')).toBeVisible({ visible: !isMobile });
  await expect(rows.first()).toContainText('Next review: Not reviewed yet');

  // The row link covers the row but not its delete button.
  const pies = rows.filter({ has: page.getByRole('link', { name: 'pies', exact: true }) });
  await pies.getByTestId('delete-open').click();
  await expect(page.getByRole('dialog', { name: 'Delete this word?' })).toContainText('“pies” and its review history will be removed.');
  await page.getByTestId('delete-confirm').click();
  await expect(page.getByTestId('vocabulary-row-link')).toHaveText(['psa']);
  await expect(page).toHaveURL(/\/vocabulary\?sort=alphabetical$/);

  // Anywhere else on the row opens the item.
  await rows.first().getByTestId('vocabulary-row-translation').click({ force: true });
  await expect(page.getByTestId('item-front')).toHaveText('psa');
});

test('edits an item, shows a conflict with fresh data, archives, restores, converts, and deletes', async ({ page }) => {
  const [item] = await seed(page.request, 'lemma');
  if (!item) {
    throw new Error('item missing');
  }
  await page.goto(`/vocabulary/${item.id}`);
  await expect(page.getByTestId('item-front')).toHaveText('pies');
  await expect(page.getByTestId('item-no-history')).toBeVisible();
  await expect(page.getByTestId('convert-offer')).toHaveCount(0);

  // Edit the translation and note.
  await page.getByTestId('item-translation').fill('мой пёс');
  await page.getByTestId('item-note').fill('first note');
  await page.getByTestId('item-save').click();
  await expect(page.getByTestId('item-translation-source')).toHaveText('Edited by you');
  await expect(page.getByTestId('item-saved-translation')).toHaveText('мой пёс');
  await expect(page.getByTestId('item-save')).toBeDisabled();

  // Another tab changes the note first: the page says so and shows the fresh item.
  expect((await send(page.request, 'PATCH', `/api/vocabulary/${item.id}`, { expectedVersion: 2, note: 'from another tab' })).status()).toBe(200);
  await page.getByTestId('item-note').fill('my change');
  await page.getByTestId('item-save').click();
  await expect(page.getByTestId('item-notice')).toContainText('changed elsewhere');
  await expect(page.getByTestId('item-note')).toHaveValue('from another tab');

  // Archive and restore.
  await page.getByTestId('item-archive').click();
  await expect(page.getByTestId('archived-badge')).toBeVisible();
  await expect(page.getByTestId('item-due')).toHaveText('Paused while archived');
  await page.getByTestId('item-archive').click();
  await expect(page.getByTestId('archived-badge')).toHaveCount(0);

  // A new translation language: the saved item keeps Russian until converted.
  expect((await send(page.request, 'PATCH', '/api/settings', { translationLanguage: 'en' })).status()).toBe(200);
  await page.reload();
  await expect(page.getByTestId('language-badge')).toHaveText('Russian');
  await page.getByTestId('convert-open').click();
  await expect(page.getByTestId('convert-current')).toHaveText('мой пёс');
  await expect(page.getByTestId('convert-overwrite-warning')).toBeVisible();
  const proposal = (await page.getByTestId('convert-proposal').textContent())?.trim() ?? '';
  expect(proposal).not.toBe('');
  await expect(page.getByTestId('convert-confirm')).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Replace my edited translation' }).check();
  await page.getByTestId('convert-confirm').click();
  await expect(page.getByTestId('language-badge')).toHaveText('English');
  await expect(page.getByTestId('item-translation')).toHaveValue(proposal);
  await expect(page.getByTestId('convert-offer')).toHaveCount(0);
  await expect(page.getByTestId('item-due')).toHaveText('Not reviewed yet');

  // Delete asks first, then returns to the list.
  await page.getByTestId('delete-open').click();
  await page.getByTestId('delete-confirm').click();
  await expect(page).toHaveURL(/\/vocabulary$/);
  await expect(page.getByTestId('vocabulary-empty')).toContainText('No saved words yet.');
});

test.describe('at 360 px', () => {
  test.use({ viewport: { width: 360, height: 780 } });

  test('the list and the item page fit without horizontal scrolling', async ({ page }) => {
    const [item] = await seed(page.request, 'both');
    await page.goto('/vocabulary');
    await expect(page.getByTestId('vocabulary-row-link')).toHaveCount(2);
    await expectNoHorizontalOverflow(page);
    await page.goto(`/vocabulary/${item?.id ?? ''}`);
    await expect(page.getByTestId('item-front')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
