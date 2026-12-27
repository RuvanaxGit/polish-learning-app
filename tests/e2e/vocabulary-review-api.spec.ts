import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, APIResponse, PlaywrightWorkerArgs } from '@playwright/test';
import { lookupResponseSchema } from '../../shared/contracts/dictionary-api';
import { answerReviewResponseSchema, reviewQueueResponseSchema } from '../../shared/contracts/review';
import {
  saveVocabularyResponseSchema,
  translationPreviewResponseSchema,
  vocabularyItemDetailResponseSchema,
  vocabularyItemSchema,
  vocabularyListResponseSchema,
} from '../../shared/contracts/vocabulary';
import type { SaveVocabularyRequest, VocabularyItemResponse } from '../../shared/contracts/vocabulary';
import { signInAsNewUser } from './support/session';

// HTTP-level checks of the vocabulary and review endpoints (Phase 4 step 4.6).
// The use cases are covered by integration tests (vocabulary, conversion,
// review); this spec checks the HTTP layer: authentication, validation,
// ownership, the status and conflict codes, and the strict response schemas.
// Fake LLM provider only (D-47). Desktop project only (playwright.config.ts).

let api: APIRequestContext;
let origin: string;

test.beforeEach(async ({ playwright, baseURL }) => {
  origin = baseURL ?? '';
  api = await playwright.request.newContext({ baseURL });
  await signInAsNewUser(api, origin);
});

test.afterEach(async () => {
  await api.dispose();
});

const json = { 'content-type': 'application/json' };
const send = (context: APIRequestContext, method: 'POST' | 'PATCH' | 'PUT', path: string, data: unknown): Promise<APIResponse> =>
  context.fetch(path, { method, headers: { ...json, origin }, data: data as Record<string, unknown> });
const remove = (context: APIRequestContext, path: string) => context.delete(path, { headers: { origin } });
const errorCode = async (response: APIResponse) => (await response.json()).error.code as string;

async function expectError(response: APIResponse, status: number, code: string) {
  expect(response.status()).toBe(status);
  expect(await errorCode(response)).toBe(code);
}

async function newUser(playwright: PlaywrightWorkerArgs['playwright'], baseURL: string | undefined) {
  const context = await playwright.request.newContext({ baseURL });
  await signInAsNewUser(context, origin);
  return context;
}

async function setSettings(context: APIRequestContext, settings: Record<string, unknown>) {
  expect((await send(context, 'PATCH', '/api/settings', settings)).status()).toBe(200);
}

/** A save request for `psa` (genitive of `pies`), from the recorded fake-provider answer (ru). */
async function psaRequest(context: APIRequestContext, mode: SaveVocabularyRequest['mode']): Promise<SaveVocabularyRequest> {
  const lookup = lookupResponseSchema.parse(await (await send(context, 'POST', '/api/dictionary/lookup', { q: 'psa' })).json());
  const analysis = lookup.analyses.find(item => item.lexeme.lemma === 'pies' && item.translation !== null);
  if (!analysis?.translation) {
    throw new Error('pies analysis missing');
  }
  return { lexemeId: analysis.lexeme.id, wordFormId: analysis.wordFormId, mode, translation: analysis.translation.text, translationLanguage: 'ru', sourceQuery: 'psa' };
}

async function save(context: APIRequestContext, mode: SaveVocabularyRequest['mode']) {
  const response = await send(context, 'POST', '/api/vocabulary', await psaRequest(context, mode));
  expect(response.status()).toBe(201);
  return saveVocabularyResponseSchema.parse(await response.json()).items.map(saved => saved.item);
}

async function saveLemma(context: APIRequestContext): Promise<VocabularyItemResponse> {
  const [item] = await save(context, 'lemma');
  if (!item) {
    throw new Error('lemma item missing');
  }
  return item;
}

async function patchItem(context: APIRequestContext, id: string, data: unknown) {
  return send(context, 'PATCH', `/api/vocabulary/${id}`, data);
}

async function queue(context: APIRequestContext, query = '') {
  const response = await context.get(`/api/review/queue${query}`);
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toBe('private, no-store');
  return reviewQueueResponseSchema.parse(await response.json());
}

const answer = (context: APIRequestContext, data: Record<string, unknown>) => send(context, 'POST', '/api/review/answers', data);

test.describe('authentication and CSRF', () => {
  test('every endpoint answers 401 without a session', async ({ playwright, baseURL }) => {
    const anonymous = await playwright.request.newContext({ baseURL });
    const id = randomUUID();
    const responses = await Promise.all([
      anonymous.get('/api/vocabulary'),
      send(anonymous, 'POST', '/api/vocabulary', {}),
      anonymous.get(`/api/vocabulary/${id}`),
      send(anonymous, 'PATCH', `/api/vocabulary/${id}`, { archived: true }),
      remove(anonymous, `/api/vocabulary/${id}`),
      send(anonymous, 'POST', `/api/vocabulary/${id}/translation-preview`, {}),
      send(anonymous, 'PUT', `/api/vocabulary/${id}/translation`, {}),
      anonymous.get('/api/review/queue'),
      answer(anonymous, {}),
    ]);
    for (const response of responses) {
      expect(response.status()).toBe(401);
      expect(await response.json()).toEqual({ error: { code: 'unauthenticated', message: 'Authentication required' } });
    }
    await anonymous.dispose();
  });

  test('mutating routes reject a missing or foreign Origin with 403 and change nothing', async () => {
    const item = await saveLemma(api);
    const path = `/api/vocabulary/${item.id}`;
    for (const headers of [{}, { origin: 'https://evil.example' }]) {
      const responses = [
        await api.fetch(path, { method: 'PATCH', headers: { ...json, ...headers }, data: { archived: true } }),
        await api.fetch(`${path}/translation`, { method: 'PUT', headers: { ...json, ...headers }, data: {} }),
        await api.fetch(path, { method: 'DELETE', headers }),
        await api.fetch('/api/review/answers', { method: 'POST', headers: { ...json, ...headers }, data: {} }),
      ];
      for (const response of responses) {
        expect(response.status()).toBe(403);
      }
    }
    const detail = vocabularyItemDetailResponseSchema.parse(await (await api.get(path)).json());
    expect(detail.item).toEqual(item);
  });
});

test.describe('vocabulary', () => {
  test('saves both items, then returns them unchanged on a repeated save; list and detail', async () => {
    const request = await psaRequest(api, 'both');
    const created = await send(api, 'POST', '/api/vocabulary', request);
    expect(created.status()).toBe(201);
    expect(created.headers()['cache-control']).toBe('private, no-store');
    const first = saveVocabularyResponseSchema.parse(await created.json());
    expect(first.items.map(saved => [saved.item.kind, saved.item.frontText, saved.created])).toEqual([['lemma', 'pies', true], ['form', 'psa', true]]);
    expect(first.items[1]?.item).toMatchObject({ translationSource: 'generated', translationLanguage: 'ru', sourceQuery: 'psa', version: 1, card: { state: 'new', reps: 0, suspended: false } });

    const repeated = await send(api, 'POST', '/api/vocabulary', request);
    expect(repeated.status()).toBe(200);
    const second = saveVocabularyResponseSchema.parse(await repeated.json());
    expect(second.items).toEqual(first.items.map(saved => ({ ...saved, created: false })));

    const list = await api.get('/api/vocabulary?kind=form&sort=alphabetical&limit=10');
    expect(list.status()).toBe(200);
    expect(list.headers()['cache-control']).toBe('private, no-store');
    expect(vocabularyListResponseSchema.parse(await list.json())).toEqual({ items: [first.items[1]?.item], total: 1 });

    const form = first.items[1]?.item;
    const detail = await api.get(`/api/vocabulary/${form?.id}`);
    expect(detail.status()).toBe(200);
    expect(vocabularyItemDetailResponseSchema.parse(await detail.json())).toEqual({ item: form, reviews: [] });
  });

  test('rejects invalid save, list, and route input with 400', async () => {
    const request = await psaRequest(api, 'form');
    for (const data of [
      { ...request, mode: 'phrase' },
      { ...request, wordFormId: null },
      { ...request, translation: '   ' },
      { ...request, translation: 'x'.repeat(301) },
      { ...request, userId: randomUUID() },
      { lexemeId: 'pies' },
    ]) {
      await expectError(await send(api, 'POST', '/api/vocabulary', data), 400, 'validation_failed');
    }
    for (const query of ['limit=0', 'limit=101', 'sort=random', 'archived=yes', 'userId=x']) {
      await expectError(await api.get(`/api/vocabulary?${query}`), 400, 'validation_failed');
    }
    await expectError(await api.get('/api/vocabulary/not-a-uuid'), 400, 'validation_failed');
  });

  test('answers 404 for an unknown lexeme and 409 when the translation language changed', async () => {
    const request = await psaRequest(api, 'lemma');
    await expectError(await send(api, 'POST', '/api/vocabulary', { ...request, lexemeId: randomUUID() }), 404, 'not_found');
    await expectError(await send(api, 'POST', '/api/vocabulary', { ...request, translationLanguage: 'en' }), 409, 'translation_language_changed');
  });

  test('another user\'s item is 404 on every item route and is not changed', async ({ playwright, baseURL }) => {
    const item = await saveLemma(api);
    const other = await newUser(playwright, baseURL);
    const path = `/api/vocabulary/${item.id}`;
    for (const response of [
      await other.get(path),
      await patchItem(other, item.id, { archived: true }),
      await patchItem(other, item.id, { expectedVersion: 1, note: 'mine' }),
      await send(other, 'POST', `${path}/translation-preview`, {}),
      await send(other, 'PUT', `${path}/translation`, { expectedVersion: 1, confirmOverwriteEdited: true, proposal: { text: 'dog', language: 'ru', revision: 1 } }),
      await remove(other, path),
    ]) {
      await expectError(response, 404, 'not_found');
    }
    expect(vocabularyListResponseSchema.parse(await (await other.get('/api/vocabulary')).json()).total).toBe(0);
    await other.dispose();
    expect(vocabularyItemDetailResponseSchema.parse(await (await api.get(path)).json()).item).toEqual(item);
  });

  test('edits with the item version, archives, unarchives, and deletes', async () => {
    const item = await saveLemma(api);
    const edited = await patchItem(api, item.id, { expectedVersion: 1, translation: 'пёс', note: 'my note' });
    expect(edited.status()).toBe(200);
    expect(vocabularyItemSchema.parse(await edited.json())).toMatchObject({ translation: 'пёс', translationSource: 'edited', note: 'my note', version: 2, card: item.card });
    await expectError(await patchItem(api, item.id, { expectedVersion: 1, note: null }), 409, 'item_changed');
    for (const data of [{}, { archived: true, note: 'x' }, { note: 'x' }, { expectedVersion: 2 }, { expectedVersion: 2, note: 'x'.repeat(1001) }]) {
      await expectError(await patchItem(api, item.id, data), 400, 'validation_failed');
    }

    const archived = vocabularyItemSchema.parse(await (await patchItem(api, item.id, { archived: true })).json());
    expect(archived).toMatchObject({ version: 2, card: { suspended: true, version: item.card.version + 1, dueAt: item.card.dueAt } });
    expect(archived.archivedAt).not.toBeNull();
    expect(vocabularyListResponseSchema.parse(await (await api.get('/api/vocabulary')).json()).total).toBe(0);
    expect(vocabularyListResponseSchema.parse(await (await api.get('/api/vocabulary?archived=archived')).json()).total).toBe(1);
    const unarchived = vocabularyItemSchema.parse(await (await patchItem(api, item.id, { archived: false })).json());
    expect(unarchived).toMatchObject({ archivedAt: null, card: { suspended: false, version: item.card.version + 2 } });

    const deleted = await remove(api, `/api/vocabulary/${item.id}`);
    expect(deleted.status()).toBe(204);
    expect(await deleted.text()).toBe('');
    await expectError(await api.get(`/api/vocabulary/${item.id}`), 404, 'not_found');
    await expectError(await remove(api, `/api/vocabulary/${item.id}`), 404, 'not_found');
  });
});

test.describe('translation conversion', () => {
  test('previews and confirms a proposal, with each conflict code', async () => {
    const item = await saveLemma(api);
    const previewPath = `/api/vocabulary/${item.id}/translation-preview`;
    const confirmPath = `/api/vocabulary/${item.id}/translation`;
    await expectError(await send(api, 'POST', previewPath, {}), 409, 'already_in_language');

    // An edited text needs the overwrite confirmation.
    await patchItem(api, item.id, { expectedVersion: 1, translation: 'мой пёс' });
    await setSettings(api, { translationLanguage: 'en' });
    await expectError(await send(api, 'POST', previewPath, { language: 'uk' }), 400, 'validation_failed');
    const previewed = await send(api, 'POST', previewPath, {});
    expect(previewed.status()).toBe(200);
    expect(previewed.headers()['cache-control']).toBe('private, no-store');
    const preview = translationPreviewResponseSchema.parse(await previewed.json());
    expect(preview).toMatchObject({ itemId: item.id, itemVersion: 2, current: { text: 'мой пёс', language: 'ru', source: 'edited' }, proposal: { language: 'en' }, requiresOverwriteConfirmation: true });

    const confirm = { expectedVersion: preview.itemVersion, confirmOverwriteEdited: false, proposal: preview.proposal };
    await expectError(await send(api, 'PUT', confirmPath, { ...confirm, expectedVersion: 1 }), 409, 'item_changed');
    await expectError(await send(api, 'PUT', confirmPath, { ...confirm, proposal: { ...preview.proposal, text: 'cat' } }), 409, 'proposal_changed');
    await expectError(await send(api, 'PUT', confirmPath, confirm), 409, 'overwrite_confirmation_required');
    await expectError(await send(api, 'PUT', confirmPath, { ...confirm, proposal: { ...preview.proposal, revision: -1 } }), 400, 'validation_failed');

    await setSettings(api, { translationLanguage: 'uk' });
    await expectError(await send(api, 'PUT', confirmPath, { ...confirm, confirmOverwriteEdited: true }), 409, 'translation_language_changed');
    await setSettings(api, { translationLanguage: 'en' });

    const confirmed = await send(api, 'PUT', confirmPath, { ...confirm, confirmOverwriteEdited: true });
    expect(confirmed.status()).toBe(200);
    expect(vocabularyItemSchema.parse(await confirmed.json())).toMatchObject({
      translation: preview.proposal.text,
      translationLanguage: 'en',
      translationSource: 'generated',
      version: 3,
      card: item.card,
    });
  });
});

test.describe('review', () => {
  test('queue: counts, cards with four previews, counts only with limit=0, and 400 for invalid queries', async () => {
    await save(api, 'both');
    const full = await queue(api);
    expect(full.counts).toEqual({ due: 0, learning: 0, newRemaining: 20 });
    expect(full.cards.map(card => [card.content.frontText, card.state, card.previews.map(preview => preview.rating)])).toEqual([
      ['pies', 'new', [1, 2, 3, 4]],
      ['psa', 'new', [1, 2, 3, 4]],
    ]);
    expect(full.cards[1]?.content).toMatchObject({ kind: 'form', lemma: 'pies', translationLanguage: 'ru' });

    const countsOnly = await queue(api, '?limit=0');
    expect(countsOnly).toMatchObject({ counts: full.counts, cards: [], nextDueAt: null });

    for (const query of ['?limit=51', '?limit=-1', '?limit=x', '?other=1']) {
      await expectError(await api.get(`/api/review/queue${query}`), 400, 'validation_failed');
    }
  });

  test('answers a card, replays the same submission, and refuses conflicting ones', async ({ playwright, baseURL }) => {
    await saveLemma(api);
    const [card] = (await queue(api)).cards;
    if (!card) {
      throw new Error('card missing');
    }
    const submission = { clientReviewId: randomUUID(), cardId: card.cardId, expectedVersion: card.version, rating: 3, durationMs: 1500 };

    const answered = await answer(api, submission);
    expect(answered.status()).toBe(200);
    expect(answered.headers()['cache-control']).toBe('private, no-store');
    const result = answerReviewResponseSchema.parse(await answered.json());
    expect(result.review).toMatchObject({ cardId: card.cardId, rating: 3, reviewedVersion: card.version, stateAfter: 'learning', replayed: false });
    expect(Date.parse(result.review.dueAfter)).toBeGreaterThan(Date.parse(result.review.reviewedAt));
    expect(result.queue).toMatchObject({ counts: { due: 0, learning: 1, newRemaining: 19 }, cards: [] });

    const replay = answerReviewResponseSchema.parse(await (await answer(api, submission)).json());
    expect(replay.review).toEqual({ ...result.review, replayed: true });

    await expectError(await answer(api, { ...submission, rating: 4 }), 409, 'review_id_reused');
    await expectError(await answer(api, { ...submission, clientReviewId: randomUUID() }), 409, 'card_changed');
    await expectError(await answer(api, { ...submission, clientReviewId: randomUUID(), expectedVersion: card.version + 1 }), 409, 'card_not_due');

    for (const data of [{ ...submission, rating: 5 }, { ...submission, clientReviewId: 'x' }, { ...submission, durationMs: -1 }, { ...submission, userId: randomUUID() }]) {
      await expectError(await answer(api, data), 400, 'validation_failed');
    }

    const other = await newUser(playwright, baseURL);
    await expectError(await answer(other, { ...submission, clientReviewId: randomUUID(), expectedVersion: card.version + 1 }), 404, 'not_found');
    await other.dispose();

    const detail = vocabularyItemDetailResponseSchema.parse(await (await api.get(`/api/vocabulary/${card.vocabularyItemId}`)).json());
    expect(detail.reviews).toEqual([{ reviewedAt: result.review.reviewedAt, rating: 3, stateBefore: 'new', stateAfter: 'learning', dueAfter: result.review.dueAfter, durationMs: 1500 }]);
  });

  test('refuses an archived item\'s card and a new card past the daily limit', async () => {
    const item = await saveLemma(api);
    const archived = vocabularyItemSchema.parse(await (await patchItem(api, item.id, { archived: true })).json());
    const base = { cardId: item.card.id, rating: 3 };
    await expectError(await answer(api, { ...base, clientReviewId: randomUUID(), expectedVersion: archived.card.version }), 409, 'card_suspended');
    expect((await queue(api)).cards).toEqual([]);

    const unarchived = vocabularyItemSchema.parse(await (await patchItem(api, item.id, { archived: false })).json());
    await setSettings(api, { dailyNewLimit: 0 });
    expect(await queue(api)).toMatchObject({ counts: { newRemaining: 0 }, cards: [] });
    await expectError(await answer(api, { ...base, clientReviewId: randomUUID(), expectedVersion: unarchived.card.version }), 409, 'new_limit_reached');
  });
});
