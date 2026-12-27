import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabaseClient } from '../../server/core/db/client';
import { createDictionaryModule } from '../../server/core/modules/dictionary/index';
import { createLlmModule } from '../../server/core/modules/llm/index';
import type { LlmProvider, ProviderRequest, ProviderResult } from '../../server/core/modules/llm/index';
import { createReviewModule } from '../../server/core/modules/review/index';
import type { CardLifecycle } from '../../server/core/modules/review/index';
import { createCardContentReader, createVocabularyModule } from '../../server/core/modules/vocabulary/index';
import type { SaveVocabularyInput } from '../../server/core/modules/vocabulary/index';
import { NotFoundError } from '../../server/core/shared/errors';
import { createFixedClock } from '../support/fixed-clock';
import { resetDatabase } from '../support/reset-database';
import { requireTestDatabaseUrl } from '../support/test-database';

// Vocabulary use cases on PostgreSQL (Phase 4 step 4.3; D-54, D-57, AC-3, AC-5).
// Saving never calls the LLM: the provider below fails the test if it is reached.

const client = createDatabaseClient({ url: requireTestDatabaseUrl(), poolMax: 10 });
const db = client.db;

afterAll(async () => {
  await client.close();
});

beforeEach(async () => {
  await resetDatabase(db);
});

const NOW = '2026-12-21T10:00:00.000Z';
const clock = createFixedClock(NOW);
const review = createReviewModule({ db, clock, settings: async () => ({ effectiveTimezone: 'Europe/Warsaw', dailyNewLimit: 20, desiredRetention: 0.9 }), content: createCardContentReader(db) });

const noCallsProvider: LlmProvider = {
  id: 'no-calls',
  async complete<T>(_request: ProviderRequest<T>): Promise<ProviderResult<T>> {
    throw new Error('vocabulary must not call the LLM');
  },
};
const llm = createLlmModule({
  db,
  config: { provider: 'openai', apiKey: 'unused-in-tests', models: { fast: 'gpt-6-luna', detail: 'gpt-6.1-terra' }, enabled: true, limits: { requestsPerDay: { lookup: 1, details: 1 }, tokensPerDay: 1, dailyBudgetMicroUsd: 1, monthlyBudgetMicroUsd: 1 } },
  clock,
  provider: noCallsProvider,
  log: () => {},
});
const dictionary = createDictionaryModule({ db, llm });

function vocabularyWith(cards: CardLifecycle = review.cards) {
  return createVocabularyModule({ db, dictionary, cards, history: review.listItemReviews, clock });
}
const vocabulary = vocabularyWith();

async function one<T>(statement: ReturnType<typeof sql>): Promise<T> {
  const row = (await db.execute<Record<string, unknown>>(statement)).rows[0];
  if (!row) {
    throw new Error('no row');
  }
  return row as T;
}

async function count(table: string): Promise<number> {
  return Number((await one<{ n: string }>(sql`SELECT count(*)::text AS n FROM ${sql.identifier(table)}`)).n);
}

async function appUser(email: string): Promise<string> {
  return (await one<{ id: string }>(sql`INSERT INTO "user" (name, email) VALUES ('Test', ${email}) RETURNING id`)).id;
}

async function lexeme(lemma: string, pos = 'noun', discriminator = 'm2'): Promise<string> {
  return (await one<{ id: string }>(sql`
    INSERT INTO lexemes (lemma, lemma_key, pos, discriminator, source, source_version)
    VALUES (${lemma}, ${lemma.toLowerCase()}, ${pos}, ${discriminator}, 'llm', 'v') RETURNING id`)).id;
}

async function wordForm(lexemeId: string, form: string, grammaticalCase: string): Promise<string> {
  const tags = JSON.stringify({ verbForm: null, case: grammaticalCase, number: 'sg', gender: null, person: null, tense: null, mood: null, degree: null });
  return (await one<{ id: string }>(sql`
    INSERT INTO word_forms (lexeme_id, form, form_key, tags, tag_key, source, source_version)
    VALUES (${lexemeId}, ${form}, ${form.toLowerCase()}, ${tags}::jsonb, ${`case=${grammaticalCase}|number=sg`}, 'llm', 'v') RETURNING id`)).id;
}

async function translation(lexemeId: string, text: string, language = 'ru'): Promise<void> {
  await db.execute(sql`
    INSERT INTO lexeme_translations (lexeme_id, language, short_translation, source, source_version)
    VALUES (${lexemeId}, ${language}, ${text}, 'llm', 'v')`);
}

/** `pies` with `psa` as genitive and accusative, and a Russian translation. */
async function pies() {
  const lexemeId = await lexeme('pies');
  const genitive = await wordForm(lexemeId, 'psa', 'gen');
  const accusative = await wordForm(lexemeId, 'psa', 'acc');
  await translation(lexemeId, 'собака');
  return { lexemeId, genitive, accusative };
}

function saveInput(userId: string, overrides: Partial<SaveVocabularyInput> & Pick<SaveVocabularyInput, 'lexemeId'>): SaveVocabularyInput {
  return { userId, currentLanguage: 'ru', wordFormId: null, mode: 'lemma', translation: 'собака', translationLanguage: 'ru', sourceQuery: null, ...overrides };
}

async function saveLemma(userId: string, lemma: string, translationText: string, extra: Partial<SaveVocabularyInput> = {}) {
  const lexemeId = await lexeme(lemma);
  const [saved] = (await vocabulary.saveVocabulary(saveInput(userId, { lexemeId, translation: translationText, ...extra }))).items;
  if (!saved) {
    throw new Error('nothing saved');
  }
  return saved.item;
}

describe('saveVocabulary', () => {
  it('creates an item with a New card due now, and returns it unchanged on a repeated save', async () => {
    const userId = await appUser('a@example.com');
    const { lexemeId } = await pies();

    const first = await vocabulary.saveVocabulary(saveInput(userId, { lexemeId, sourceQuery: 'Pies' }));
    expect(first.items).toHaveLength(1);
    const saved = first.items[0]!;
    expect(saved.created).toBe(true);
    expect(saved.item).toMatchObject({
      kind: 'lemma', frontText: 'pies', lemma: 'pies', pos: 'noun', discriminator: 'm2', formKey: null, formTags: null,
      translation: 'собака', translationLanguage: 'ru', translationSource: 'generated', sourceQuery: 'Pies', version: 1, archivedAt: null,
    });
    expect(saved.item.card).toMatchObject({ state: 0, reps: 0, lapses: 0, lastReviewAt: null, version: 1, suspended: false });
    expect(saved.item.card.dueAt.toISOString()).toBe(NOW);

    const again = await vocabulary.saveVocabulary(saveInput(userId, { lexemeId, translation: 'пёс' }));
    expect(again.items[0]).toEqual({ item: saved.item, created: false });
    expect(await count('vocabulary_items')).toBe(1);
    expect(await count('cards')).toBe(1);
  });

  it('saves one form item holding every known reading, whichever reading was sent (AC-5)', async () => {
    const userId = await appUser('a@example.com');
    const { lexemeId, genitive, accusative } = await pies();

    const both = await vocabulary.saveVocabulary(saveInput(userId, { lexemeId, wordFormId: genitive, mode: 'both' }));
    expect(both.items.map(entry => [entry.item.kind, entry.item.frontText, entry.created])).toEqual([['lemma', 'pies', true], ['form', 'psa', true]]);
    const form = both.items[1]!.item;
    expect(form).toMatchObject({ wordFormId: genitive, formKey: 'psa' });
    expect(form.formTags?.map(tags => tags.case)).toEqual(['acc', 'gen']);

    const viaAccusative = await vocabulary.saveVocabulary(saveInput(userId, { lexemeId, wordFormId: accusative, mode: 'form' }));
    expect(viaAccusative.items).toEqual([{ item: form, created: false }]);
    expect(await count('cards')).toBe(2);
  });

  it('snapshots a single reading when only one is known', async () => {
    const userId = await appUser('a@example.com');
    const lexemeId = await lexeme('kot');
    const genitive = await wordForm(lexemeId, 'kota', 'gen');

    const { items } = await vocabulary.saveVocabulary(saveInput(userId, { lexemeId, wordFormId: genitive, mode: 'form', translation: 'кот' }));
    expect(items.map(entry => entry.item.kind)).toEqual(['form']);
    expect(items[0]!.item.formTags).toHaveLength(1);
  });

  it('saves a form spelled like its lemma as the lemma item only', async () => {
    const userId = await appUser('a@example.com');
    const lexemeId = await lexeme('dom', 'noun', 'm3');
    const accusative = await wordForm(lexemeId, 'dom', 'acc');

    const both = await vocabulary.saveVocabulary(saveInput(userId, { lexemeId, wordFormId: accusative, mode: 'both', translation: 'дом' }));
    expect(both.items.map(entry => [entry.item.kind, entry.created])).toEqual([['lemma', true]]);
    const form = await vocabulary.saveVocabulary(saveInput(userId, { lexemeId, wordFormId: accusative, mode: 'form', translation: 'дом' }));
    expect(form.items.map(entry => [entry.item.kind, entry.created])).toEqual([['lemma', false]]);
    expect(await count('vocabulary_items')).toBe(1);
  });

  it('derives the translation source from the active dictionary row at save time (D-54)', async () => {
    const userId = await appUser('a@example.com');
    const source = async (lemma: string, setup: (lexemeId: string) => Promise<void>, text: string) => {
      const lexemeId = await lexeme(lemma);
      await setup(lexemeId);
      return (await vocabulary.saveVocabulary(saveInput(userId, { lexemeId, translation: text }))).items[0]!.item.translationSource;
    };

    // Missing translation: the user typed it.
    expect(await source('las', async () => {}, 'лес')).toBe('edited');
    // Narrowed by the user.
    expect(await source('zamek', id => translation(id, 'замок, застёжка'), 'замок')).toBe('edited');
    // Changed between lookup and save: the text the user saw is no longer active.
    expect(await source('ser', id => translation(id, 'сыр (новый)'), 'сыр')).toBe('edited');
    // Invalidated between lookup and save.
    expect(await source('mleko', async (id) => {
      await translation(id, 'молоко');
      await db.execute(sql`UPDATE lexeme_translations SET invalidated_at = now(), revision = revision + 1 WHERE lexeme_id = ${id}`);
    }, 'молоко')).toBe('edited');
    // Exactly the active text, stored as sent.
    expect(await source('chleb', id => translation(id, 'хлеб'), 'хлеб')).toBe('generated');
  });

  it('refuses a language the settings no longer use, without saving', async () => {
    const userId = await appUser('a@example.com');
    const { lexemeId } = await pies();

    await expect(vocabulary.saveVocabulary(saveInput(userId, { lexemeId, currentLanguage: 'uk' })))
      .rejects.toMatchObject({ code: 'translation_language_changed' });
    expect(await count('vocabulary_items')).toBe(0);
  });

  it('rejects unknown lexemes and forms of another lexeme', async () => {
    const userId = await appUser('a@example.com');
    const { lexemeId } = await pies();
    const otherForm = await wordForm(await lexeme('kot'), 'kota', 'gen');

    await expect(vocabulary.saveVocabulary(saveInput(userId, { lexemeId: '01900000-0000-7000-8000-000000000000' }))).rejects.toThrow(NotFoundError);
    await expect(vocabulary.saveVocabulary(saveInput(userId, { lexemeId, wordFormId: otherForm, mode: 'form' }))).rejects.toThrow(NotFoundError);
  });

  it('rolls back the item when card creation fails', async () => {
    const userId = await appUser('a@example.com');
    const { lexemeId, genitive } = await pies();
    let calls = 0;
    const failing = vocabularyWith({
      ...review.cards,
      create: async (tx, input) => {
        calls += 1;
        if (calls === 2) {
          throw new Error('card insert failed');
        }
        await review.cards.create(tx, input);
      },
    });

    await expect(failing.saveVocabulary(saveInput(userId, { lexemeId, wordFormId: genitive, mode: 'both' }))).rejects.toThrow('card insert failed');
    expect(await count('vocabulary_items')).toBe(0);
    expect(await count('cards')).toBe(0);
  });

  it('creates each item and card once under parallel "save both" requests', async () => {
    const userId = await appUser('a@example.com');
    const { lexemeId, genitive, accusative } = await pies();

    const results = await Promise.all([genitive, accusative, genitive, accusative].map(wordFormId =>
      vocabulary.saveVocabulary(saveInput(userId, { lexemeId, wordFormId, mode: 'both' }))));
    expect(await count('vocabulary_items')).toBe(2);
    expect(await count('cards')).toBe(2);
    const ids = new Set(results.flatMap(result => result.items.map(entry => entry.item.id)));
    expect(ids.size).toBe(2);
    expect(results.flatMap(result => result.items).filter(entry => entry.created)).toHaveLength(2);
  });

  it('returns an archived item flagged, without unarchiving it', async () => {
    const userId = await appUser('a@example.com');
    const { lexemeId } = await pies();
    const { items } = await vocabulary.saveVocabulary(saveInput(userId, { lexemeId }));
    await vocabulary.archiveVocabularyItem(userId, items[0]!.item.id);

    const again = await vocabulary.saveVocabulary(saveInput(userId, { lexemeId }));
    expect(again.items[0]!.created).toBe(false);
    expect(again.items[0]!.item.archivedAt?.toISOString()).toBe(NOW);
    expect(again.items[0]!.item.card.suspended).toBe(true);
  });
});

describe('archive and unarchive', () => {
  it('suspend and resume the card, bump its version on a state change only, and keep FSRS fields (AC-3)', async () => {
    const userId = await appUser('a@example.com');
    const item = await saveLemma(userId, 'pies', 'собака');
    // A reviewed card, so the scheduling fields are not defaults.
    await db.execute(sql`
      UPDATE cards SET state = 2, due_at = '2026-12-01T08:00:00Z', stability = 12.5, difficulty = 4.25, reps = 5, lapses = 1,
        learning_step = 0, last_review_at = '2026-11-19T08:00:00Z' WHERE id = ${item.card.id}`);
    const scheduling = sql`SELECT state, due_at, stability, difficulty, reps, lapses, learning_step, last_review_at, scheduler_version FROM cards WHERE id = ${item.card.id}`;
    const before = await one(scheduling);

    const archived = await vocabulary.archiveVocabularyItem(userId, item.id);
    expect(archived.archivedAt?.toISOString()).toBe(NOW);
    expect(archived.card).toMatchObject({ suspended: true, version: 2 });
    // Archiving does not change the item's edit token.
    expect(archived.version).toBe(1);
    expect((await vocabulary.archiveVocabularyItem(userId, item.id)).card.version).toBe(2);

    const resumed = await vocabulary.unarchiveVocabularyItem(userId, item.id);
    expect(resumed.archivedAt).toBeNull();
    expect(resumed.card).toMatchObject({ suspended: false, version: 3 });
    expect((await vocabulary.unarchiveVocabularyItem(userId, item.id)).card.version).toBe(3);

    expect(await one(scheduling)).toEqual(before);
    expect(await count('review_logs')).toBe(0);
  });
});

describe('editVocabularyItem', () => {
  it('marks a changed translation as edited, bumps the version, and leaves the card alone', async () => {
    const userId = await appUser('a@example.com');
    const item = await saveLemma(userId, 'zamek', 'замок');

    const edited = await vocabulary.editVocabularyItem({ userId, itemId: item.id, expectedVersion: 1, translation: ' замок (castle) ', note: 'zamek królewski' });
    expect(edited).toMatchObject({ translation: ' замок (castle) ', translationSource: 'edited', note: 'zamek królewski', version: 2 });
    expect(edited.card).toEqual(item.card);

    await expect(vocabulary.editVocabularyItem({ userId, itemId: item.id, expectedVersion: 1, note: null }))
      .rejects.toMatchObject({ code: 'item_changed' });

    // Unchanged values write nothing; clearing the note is a change.
    expect((await vocabulary.editVocabularyItem({ userId, itemId: item.id, expectedVersion: 2, translation: ' замок (castle) ' })).version).toBe(2);
    expect(await vocabulary.editVocabularyItem({ userId, itemId: item.id, expectedVersion: 2, note: null })).toMatchObject({ note: null, version: 3 });
  });

  it('keeps the source of an unchanged translation', async () => {
    const userId = await appUser('a@example.com');
    const lexemeId = await lexeme('kot');
    await translation(lexemeId, 'кот');
    const [saved] = (await vocabulary.saveVocabulary(saveInput(userId, { lexemeId, translation: 'кот' }))).items;

    const edited = await vocabulary.editVocabularyItem({ userId, itemId: saved!.item.id, expectedVersion: 1, translation: 'кот', note: 'note' });
    expect(edited).toMatchObject({ translationSource: 'generated', note: 'note', version: 2 });
  });
});

describe('deleteVocabularyItem', () => {
  it('deletes the item, its card, and its logs', async () => {
    const userId = await appUser('a@example.com');
    const item = await saveLemma(userId, 'pies', 'собака');
    await db.execute(sql`
      INSERT INTO review_logs (user_id, card_id, client_review_id, card_version, rating, state_before, state_after, due_before, due_after,
        stability_before, stability_after, difficulty_before, difficulty_after, learning_step_before, learning_step_after, desired_retention, reviewed_at, scheduler_version)
      VALUES (${userId}, ${item.card.id}, '01900000-0000-7000-8000-00000000000a', 1, 3, 0, 1, now(), now(), 0, 2.3, 0, 5.1, 0, 1, 0.9, now(), 'test')`);

    await vocabulary.deleteVocabularyItem(userId, item.id);
    expect([await count('vocabulary_items'), await count('cards'), await count('review_logs')]).toEqual([0, 0, 0]);
    await expect(vocabulary.deleteVocabularyItem(userId, item.id)).rejects.toThrow(NotFoundError);
  });
});

describe('ownership', () => {
  it('treats another user\'s item as missing everywhere', async () => {
    const owner = await appUser('a@example.com');
    const other = await appUser('b@example.com');
    const item = await saveLemma(owner, 'pies', 'собака');

    await expect(vocabulary.getVocabularyItem(other, item.id)).rejects.toThrow(NotFoundError);
    await expect(vocabulary.editVocabularyItem({ userId: other, itemId: item.id, expectedVersion: 1, note: 'x' })).rejects.toThrow(NotFoundError);
    await expect(vocabulary.archiveVocabularyItem(other, item.id)).rejects.toThrow(NotFoundError);
    await expect(vocabulary.unarchiveVocabularyItem(other, item.id)).rejects.toThrow(NotFoundError);
    await expect(vocabulary.deleteVocabularyItem(other, item.id)).rejects.toThrow(NotFoundError);
    await expect(vocabulary.getVocabularyItem(owner, 'not-a-uuid')).rejects.toThrow(NotFoundError);
    expect(await vocabulary.listVocabulary(other)).toEqual({ items: [], total: 0 });

    // The other user can save the same lexeme as their own item.
    const { items } = await vocabulary.saveVocabulary(saveInput(other, { lexemeId: item.lexemeId }));
    expect(items[0]!.created).toBe(true);
    expect(await vocabulary.getVocabularyItem(owner, item.id)).toEqual(item);
  });
});

describe('listVocabulary', () => {
  it('searches Polish text and translations with literal wildcards', async () => {
    const userId = await appUser('a@example.com');
    await saveLemma(userId, 'pies', '100% собака');
    await saveLemma(userId, 'kot', 'кот_кошка');
    await saveLemma(userId, 'Łódź', 'лодка');

    const fronts = async (search: string) => (await vocabulary.listVocabulary(userId, { search })).items.map(item => item.frontText);
    expect(await fronts('%')).toEqual(['pies']);
    expect(await fronts('_')).toEqual(['kot']);
    expect(await fronts('łÓ')).toEqual(['Łódź']);
    expect(await fronts('  ЛОДКА ')).toEqual(['Łódź']);
    expect(await fronts('o')).toEqual(['kot']);
    await expect(vocabulary.listVocabulary(userId, { search: 'x'.repeat(101) })).rejects.toMatchObject({ code: 'validation_failed' });
  });

  it('sorts in Polish alphabetical order, by due date, and newest first', async () => {
    const userId = await appUser('a@example.com');
    const saved: Record<string, string> = {};
    for (const lemma of ['zebra', 'łódź', 'Żaba', 'lato', 'ćma', 'cyrk', 'źle', 'mama']) {
      saved[lemma] = (await saveLemma(userId, lemma, `t-${lemma}`)).card.id;
    }
    const fronts = async (sort: 'alphabetical' | 'due' | 'added') => (await vocabulary.listVocabulary(userId, { sort })).items.map(item => item.frontText);

    expect(await fronts('alphabetical')).toEqual(['cyrk', 'ćma', 'lato', 'łódź', 'mama', 'zebra', 'źle', 'Żaba']);
    await db.execute(sql`UPDATE cards SET due_at = due_at - interval '1 day' WHERE id = ${saved.mama}`);
    await db.execute(sql`UPDATE cards SET due_at = due_at + interval '1 day' WHERE id = ${saved.zebra}`);
    const byDue = await fronts('due');
    expect(byDue[0]).toBe('mama');
    expect(byDue.at(-1)).toBe('zebra');
    expect((await fronts('added'))[0]).toBe('mama');
  });

  it('filters by kind, part of speech, language, and archive state, with paging', async () => {
    const userId = await appUser('a@example.com');
    const { lexemeId, genitive } = await pies();
    await vocabulary.saveVocabulary(saveInput(userId, { lexemeId, wordFormId: genitive, mode: 'both' }));
    const verb = await lexeme('robić', 'verb', 'impf');
    await vocabulary.saveVocabulary(saveInput(userId, { lexemeId: verb, translation: 'to do', translationLanguage: 'en', currentLanguage: 'en' }));
    const archived = await saveLemma(userId, 'kot', 'кот');
    await vocabulary.archiveVocabularyItem(userId, archived.id);

    const fronts = async (input: Parameters<typeof vocabulary.listVocabulary>[1]) => (await vocabulary.listVocabulary(userId, { sort: 'alphabetical', ...input })).items.map(item => item.frontText);
    expect(await fronts({})).toEqual(['pies', 'psa', 'robić']);
    expect(await fronts({ kind: 'form' })).toEqual(['psa']);
    expect(await fronts({ pos: 'verb' })).toEqual(['robić']);
    expect(await fronts({ language: 'ru' })).toEqual(['pies', 'psa']);
    expect(await fronts({ archived: 'archived' })).toEqual(['kot']);
    expect(await fronts({ archived: 'all' })).toEqual(['kot', 'pies', 'psa', 'robić']);

    const page = await vocabulary.listVocabulary(userId, { sort: 'alphabetical', limit: 2, offset: 1 });
    expect([page.items.map(item => item.frontText), page.total]).toEqual([['psa', 'robić'], 3]);
    await expect(vocabulary.listVocabulary(userId, { limit: 101 })).rejects.toMatchObject({ code: 'validation_failed' });
  });
});
