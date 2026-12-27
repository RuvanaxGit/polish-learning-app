import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabaseClient } from '../../server/core/db/client';
import { createDictionaryModule } from '../../server/core/modules/dictionary/index';
import { createLlmModule } from '../../server/core/modules/llm/index';
import type { LlmProvider, ProviderRequest, ProviderResult } from '../../server/core/modules/llm/index';
import { createReviewModule } from '../../server/core/modules/review/index';
import { createCardContentReader, createVocabularyModule } from '../../server/core/modules/vocabulary/index';
import type { ConfirmTranslationInput, TranslationPreview } from '../../server/core/modules/vocabulary/index';
import { LlmFailedError, LlmUnavailableError, QuotaExceededError } from '../../server/core/shared/errors';
import { createFixedClock } from '../support/fixed-clock';
import { resetDatabase } from '../support/reset-database';
import { requireTestDatabaseUrl } from '../support/test-database';

// Translation conversion on PostgreSQL (Phase 4 step 4.4; D-56, AC-2). The
// provider is scripted and counts calls; no network, no real key.

const client = createDatabaseClient({ url: requireTestDatabaseUrl(), poolMax: 10 });
const db = client.db;

afterAll(async () => {
  await client.close();
});

beforeEach(async () => {
  await resetDatabase(db);
});

const clock = createFixedClock('2026-12-21T10:00:00.000Z');
const review = createReviewModule({ db, clock, settings: async () => ({ effectiveTimezone: 'Europe/Warsaw', dailyNewLimit: 20, desiredRetention: 0.9 }), content: createCardContentReader(db) });
const usage = { inputTokens: 200, cachedInputTokens: 0, cacheWrite30mTokens: 0, cacheWrite12hTokens: 0, outputTokens: 20, reasoningTokens: 0 };

function setup(options: Readonly<{ lookupLimit?: number; enabled?: boolean; refuse?: boolean; text?: (call: number) => string }> = {}) {
  const calls = { shortTranslation: 0, other: 0 };
  const provider: LlmProvider = {
    id: 'scripted',
    async complete<T>(request: ProviderRequest<T>): Promise<ProviderResult<T>> {
      if (request.schemaName !== 'polish_short_translations') {
        calls.other += 1;
        throw new Error('unexpected feature');
      }
      calls.shortTranslation += 1;
      if (options.refuse) {
        return { kind: 'refusal', usage, latencyMs: 5 };
      }
      const payload = JSON.parse(request.input) as { items: { index: number }[] };
      const items = payload.items.map(item => ({ index: item.index, shortTranslation: options.text?.(calls.shortTranslation) ?? 'dog' }));
      return { kind: 'ok', output: request.schema.parse({ items }), usage, latencyMs: 5 };
    },
  };
  const llm = createLlmModule({
    db,
    config: {
      provider: 'openai',
      apiKey: 'unused-in-tests',
      models: { fast: 'gpt-6-luna', detail: 'gpt-6.1-terra' },
      enabled: options.enabled ?? true,
      limits: { requestsPerDay: { lookup: options.lookupLimit ?? 1_000, details: 1_000 }, tokensPerDay: 10_000_000, dailyBudgetMicroUsd: 100_000_000, monthlyBudgetMicroUsd: 1_000_000_000 },
    },
    clock,
    provider,
    log: () => {},
  });
  const dictionary = createDictionaryModule({ db, llm });
  return { calls, dictionary, vocabulary: createVocabularyModule({ db, dictionary, cards: review.cards, history: review.listItemReviews, clock }) };
}

async function one<T>(statement: ReturnType<typeof sql>): Promise<T> {
  const row = (await db.execute<Record<string, unknown>>(statement)).rows[0];
  if (!row) {
    throw new Error('no row');
  }
  return row as T;
}

/** A user with `pies` saved in Russian; `edited` unless the text equals the dictionary's. */
async function savedItem(vocabulary: ReturnType<typeof setup>['vocabulary'], translation = 'пёс') {
  const userId = (await one<{ id: string }>(sql`INSERT INTO "user" (name, email) VALUES ('Test', 'a@example.com') RETURNING id`)).id;
  const lexemeId = (await one<{ id: string }>(sql`
    INSERT INTO lexemes (lemma, lemma_key, pos, discriminator, source, source_version) VALUES ('pies', 'pies', 'noun', 'm2', 'llm', 'v') RETURNING id`)).id;
  await db.execute(sql`INSERT INTO lexeme_translations (lexeme_id, language, short_translation, source, source_version) VALUES (${lexemeId}, 'ru', 'собака', 'llm', 'v')`);
  const [saved] = (await vocabulary.saveVocabulary({ userId, currentLanguage: 'ru', lexemeId, wordFormId: null, mode: 'lemma', translation, translationLanguage: 'ru', sourceQuery: null })).items;
  return { userId, lexemeId, item: saved!.item };
}

async function englishRow(lexemeId: string, text = 'dog'): Promise<void> {
  await db.execute(sql`INSERT INTO lexeme_translations (lexeme_id, language, short_translation, source, source_version) VALUES (${lexemeId}, 'en', ${text}, 'llm', 'v')`);
}

async function invalidateEnglish(lexemeId: string): Promise<void> {
  await db.execute(sql`UPDATE lexeme_translations SET invalidated_at = now(), revision = revision + 1 WHERE lexeme_id = ${lexemeId} AND language = 'en'`);
}

async function cardRow(cardId: string) {
  return one(sql`SELECT * FROM cards WHERE id = ${cardId}`);
}

async function usageRows() {
  return (await db.execute<{ feature: string; status: string }>(sql`SELECT feature, status FROM llm_usage ORDER BY created_at`)).rows;
}

function confirmInput(userId: string, preview: TranslationPreview, overrides: Partial<ConfirmTranslationInput> = {}): ConfirmTranslationInput {
  return { userId, itemId: preview.itemId, currentLanguage: 'en', expectedVersion: preview.itemVersion, confirmOverwriteEdited: true, proposal: preview.proposal, ...overrides };
}

describe('translation conversion', () => {
  it('previews a cached translation at no cost and confirms it without the LLM or the card', async () => {
    const { vocabulary, calls } = setup();
    const { userId, lexemeId, item } = await savedItem(vocabulary, 'собака');
    await englishRow(lexemeId);
    const cardBefore = await cardRow(item.card.id);

    const preview = await vocabulary.previewTranslation({ userId, itemId: item.id, currentLanguage: 'en' });
    expect(preview).toEqual({
      itemId: item.id, itemVersion: 1, current: { text: 'собака', language: 'ru', source: 'generated' }, proposal: { text: 'dog', language: 'en', revision: 0 }, requiresOverwriteConfirmation: false,
    });
    expect(await vocabulary.getVocabularyItem(userId, item.id)).toEqual(item);

    const confirmed = await vocabulary.confirmTranslation(confirmInput(userId, preview, { confirmOverwriteEdited: false }));
    expect(confirmed).toMatchObject({ translation: 'dog', translationLanguage: 'en', translationSource: 'generated', version: 2 });
    expect(await cardRow(item.card.id)).toEqual(cardBefore);
    expect(calls).toEqual({ shortTranslation: 0, other: 0 });
    expect(await usageRows()).toEqual([]);
  });

  it('fetches a missing translation once, counted in the lookup bucket', async () => {
    const { vocabulary, calls } = setup();
    const { userId, item } = await savedItem(vocabulary);

    const preview = await vocabulary.previewTranslation({ userId, itemId: item.id, currentLanguage: 'en' });
    expect(preview).toMatchObject({ proposal: { text: 'dog', language: 'en', revision: 0 }, requiresOverwriteConfirmation: true });
    await vocabulary.previewTranslation({ userId, itemId: item.id, currentLanguage: 'en' });
    expect(calls.shortTranslation).toBe(1);
    expect(await usageRows()).toEqual([{ feature: 'short_translation', status: 'succeeded' }]);

    await expect(vocabulary.confirmTranslation(confirmInput(userId, preview, { confirmOverwriteEdited: false })))
      .rejects.toMatchObject({ code: 'overwrite_confirmation_required' });
    expect(await vocabulary.confirmTranslation(confirmInput(userId, preview))).toMatchObject({ translation: 'dog', translationSource: 'generated' });
    expect(calls.shortTranslation).toBe(1);
  });

  it('reports quota, unavailability, and refusal without changing the item', async () => {
    const cases = [
      { options: { lookupLimit: 0 }, error: QuotaExceededError },
      { options: { enabled: false }, error: LlmUnavailableError },
      { options: { refuse: true }, error: LlmFailedError },
    ];
    for (const { options, error } of cases) {
      await resetDatabase(db);
      const { vocabulary } = setup(options);
      const { userId, item } = await savedItem(vocabulary);
      await expect(vocabulary.previewTranslation({ userId, itemId: item.id, currentLanguage: 'en' })).rejects.toThrow(error);
      expect(await vocabulary.getVocabularyItem(userId, item.id)).toEqual(item);
    }
  });

  it('refuses a proposal invalidated after the preview, with and without a refill', async () => {
    const { vocabulary } = setup({ text: () => 'dog' });
    const { userId, lexemeId, item } = await savedItem(vocabulary);
    await englishRow(lexemeId);
    const stale = await vocabulary.previewTranslation({ userId, itemId: item.id, currentLanguage: 'en' });

    await invalidateEnglish(lexemeId);
    await expect(vocabulary.confirmTranslation(confirmInput(userId, stale))).rejects.toMatchObject({ code: 'proposal_changed' });

    // The refill has the same text at a new revision: the old proposal is still refused.
    const fresh = await vocabulary.previewTranslation({ userId, itemId: item.id, currentLanguage: 'en' });
    expect(fresh.proposal).toEqual({ text: 'dog', language: 'en', revision: 1 });
    await expect(vocabulary.confirmTranslation(confirmInput(userId, stale))).rejects.toMatchObject({ code: 'proposal_changed' });
    expect(await vocabulary.confirmTranslation(confirmInput(userId, fresh))).toMatchObject({ translation: 'dog', translationLanguage: 'en', version: 2 });
  });

  it('lets exactly one of two parallel confirms win', async () => {
    const { vocabulary } = setup();
    const { userId, lexemeId, item } = await savedItem(vocabulary);
    await englishRow(lexemeId);
    const preview = await vocabulary.previewTranslation({ userId, itemId: item.id, currentLanguage: 'en' });

    const results = await Promise.allSettled([1, 2].map(() => vocabulary.confirmTranslation(confirmInput(userId, preview))));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(result => result.status === 'rejected');
    expect(rejected?.status === 'rejected' && rejected.reason).toMatchObject({ code: 'item_changed' });
    expect((await vocabulary.getVocabularyItem(userId, item.id)).version).toBe(2);
  });

  it('refuses a stale settings language and another user\'s item', async () => {
    const { vocabulary } = setup();
    const { userId, lexemeId, item } = await savedItem(vocabulary);
    await englishRow(lexemeId);
    const preview = await vocabulary.previewTranslation({ userId, itemId: item.id, currentLanguage: 'en' });
    const other = (await one<{ id: string }>(sql`INSERT INTO "user" (name, email) VALUES ('Other', 'b@example.com') RETURNING id`)).id;

    await expect(vocabulary.previewTranslation({ userId: other, itemId: item.id, currentLanguage: 'en' })).rejects.toMatchObject({ code: 'not_found' });
    await expect(vocabulary.confirmTranslation(confirmInput(other, preview))).rejects.toMatchObject({ code: 'not_found' });
    await expect(vocabulary.confirmTranslation(confirmInput(userId, preview, { currentLanguage: 'uk' }))).rejects.toMatchObject({ code: 'translation_language_changed' });
    await expect(vocabulary.previewTranslation({ userId, itemId: item.id, currentLanguage: 'ru' })).rejects.toMatchObject({ code: 'already_in_language' });
  });
});
