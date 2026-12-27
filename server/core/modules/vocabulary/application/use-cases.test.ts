import { describe, expect, it } from 'vitest';
import { createFixedClock } from '../../../../../tests/support/fixed-clock';
import type { SaveSource } from '../../dictionary/index';
import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors';
import type { VocabularyItem } from '../domain/item';
import { confirmTranslation, previewTranslation } from './convert-translation';
import { editVocabularyItem, listVocabulary, setVocabularyItemArchived } from './manage-vocabulary';
import type { ItemChanges, ItemSnapshot, UnitOfWork, VocabularyReader } from './ports';
import { saveVocabulary } from './save-vocabulary';
import type { SaveVocabularyInput } from './save-vocabulary';

// Use-case decisions with in-memory ports. Transactions, uniqueness under
// concurrency, and SQL filters are covered in tests/integration/vocabulary.test.ts.

const clock = createFixedClock('2026-12-21T10:00:00Z');
const none = { verbForm: null, case: null, number: null, gender: null, person: null, tense: null, mood: null, degree: null };
const pies = { id: 'lexeme-pies', lemma: 'pies', lemmaKey: 'pies', pos: 'noun', discriminator: 'm2' } as const;
const noConversion = {
  getTranslation: async () => {
    throw new Error('not used');
  },
  getOrFetchTranslation: async () => {
    throw new Error('not used');
  },
};

function memory() {
  const items = new Map<string, VocabularyItem>();
  const log: string[] = [];
  const asItem = (id: string, snapshot: ItemSnapshot): VocabularyItem => ({
    ...snapshot, id, note: null, version: 1, archivedAt: null, createdAt: clock.now(), updatedAt: clock.now(),
    card: { id: `card-${id}`, state: 0, dueAt: clock.now(), reps: 0, lapses: 0, lastReviewAt: null, version: 1, suspended: false },
  });
  const apply = (item: VocabularyItem, changes: ItemChanges, bumpVersion: boolean): VocabularyItem => ({ ...item, ...changes, version: item.version + (bumpVersion ? 1 : 0) });
  const uow: UnitOfWork = {
    run: work => work({
      items: {
        insertIfAbsent: async (userId, snapshot) => {
          const id = `${userId}:${snapshot.kind}:${snapshot.formKey ?? ''}`;
          if (items.has(id)) {
            return null;
          }
          items.set(id, asItem(id, snapshot));
          return id;
        },
        findIdByNaturalKey: async (userId, kind, _lexemeId, formKey) => `${userId}:${kind}:${formKey ?? ''}`,
        lock: async (userId, itemId) => (itemId.startsWith(`${userId}:`) ? items.get(itemId) ?? null : null),
        update: async (_userId, itemId, changes, bumpVersion) => {
          log.push(`update ${bumpVersion ? 'bump' : 'keep'}`);
          const item = items.get(itemId);
          if (item) {
            items.set(itemId, apply(item, changes, bumpVersion));
          }
        },
        delete: async (_userId, itemId) => items.delete(itemId),
        get: async (_userId, itemId) => items.get(itemId) ?? null,
      },
      cards: {
        create: async () => {
          log.push('card create');
        },
        suspend: async () => {
          log.push('card suspend');
          return true;
        },
        resume: async () => {
          log.push('card resume');
          return true;
        },
      },
    }),
  };
  return { items, log, uow };
}

function save(source: Partial<SaveSource> = {}) {
  const store = memory();
  const lookups: unknown[] = [];
  const run = saveVocabulary({
    uow: store.uow,
    clock,
    dictionary: {
      ...noConversion,
      getSaveSource: async (input) => {
        lookups.push(input);
        return { lexeme: pies, form: null, translation: 'собака', ...source };
      },
    },
  });
  const input = (overrides: Partial<SaveVocabularyInput> = {}): SaveVocabularyInput => ({
    userId: 'u1', currentLanguage: 'ru', lexemeId: pies.id, wordFormId: null, mode: 'lemma', translation: 'собака', translationLanguage: 'ru', sourceQuery: null, ...overrides,
  });
  return { ...store, lookups, run, input };
}

describe('saveVocabulary', () => {
  it('validates input and the language before reading the dictionary', async () => {
    const { run, input, lookups } = save();
    await expect(run(input({ translation: '   ' }))).rejects.toThrow(ValidationError);
    await expect(run(input({ translation: 'я'.repeat(301) }))).rejects.toThrow(ValidationError);
    await expect(run(input({ mode: 'form' }))).rejects.toThrow(ValidationError);
    await expect(run(input({ sourceQuery: '' }))).rejects.toThrow(ValidationError);
    await expect(run(input({ translationLanguage: 'en' }))).rejects.toMatchObject({ code: 'translation_language_changed' });
    expect(lookups).toEqual([]);
  });

  it('snapshots lemma then form, creating a card per new item only', async () => {
    const form = { id: 'form-psa', form: 'psa', formKey: 'psa', readings: [{ ...none, case: 'acc' as const }, { ...none, case: 'gen' as const }] };
    const { run, input, log } = save({ form });

    const first = await run(input({ mode: 'both', wordFormId: 'form-psa', translation: 'пёс' }));
    expect(first.items.map(entry => [entry.item.kind, entry.item.frontText, entry.item.translationSource, entry.created])).toEqual([
      ['lemma', 'pies', 'edited', true],
      ['form', 'psa', 'edited', true],
    ]);
    expect(first.items[1]!.item.formTags).toEqual(form.readings);
    expect(log).toEqual(['card create', 'card create']);

    const again = await run(input({ mode: 'both', wordFormId: 'form-psa' }));
    expect(again.items.map(entry => entry.created)).toEqual([false, false]);
    expect(again.items[0]!.item.translation).toBe('пёс');
    expect(log).toHaveLength(2);
  });

  it('marks the active dictionary text as generated and saves a lemma-spelled form as the lemma', async () => {
    const { run, input } = save({ form: { id: 'form-pies', form: 'pies', formKey: 'pies', readings: [{ ...none, case: 'nom' }] } });
    const { items } = await run(input({ mode: 'form', wordFormId: 'form-pies' }));
    expect(items.map(entry => [entry.item.kind, entry.item.translationSource])).toEqual([['lemma', 'generated']]);
  });
});

describe('item changes', () => {
  async function savedItem() {
    const store = memory();
    const run = saveVocabulary({ uow: store.uow, clock, dictionary: { ...noConversion, getSaveSource: async () => ({ lexeme: pies, form: null, translation: null }) } });
    const { items } = await run({ userId: 'u1', currentLanguage: 'ru', lexemeId: pies.id, wordFormId: null, mode: 'lemma', translation: 'собака', translationLanguage: 'ru', sourceQuery: null });
    store.log.length = 0;
    return { ...store, item: items[0]!.item };
  }

  it('edits with the expected version only, and writes nothing when nothing changes', async () => {
    const { uow, log, item } = await savedItem();
    const edit = editVocabularyItem({ uow });

    await expect(edit({ userId: 'u1', itemId: item.id, expectedVersion: 2, note: 'x' })).rejects.toThrow(ConflictError);
    await expect(edit({ userId: 'u2', itemId: item.id, expectedVersion: 1, note: 'x' })).rejects.toThrow(NotFoundError);
    await expect(edit({ userId: 'u1', itemId: item.id, expectedVersion: 1, note: 'n'.repeat(1001) })).rejects.toThrow(ValidationError);
    expect((await edit({ userId: 'u1', itemId: item.id, expectedVersion: 1, translation: 'собака', note: null })).version).toBe(1);
    expect(log).toEqual([]);
    expect(await edit({ userId: 'u1', itemId: item.id, expectedVersion: 1, translation: 'пёс' })).toMatchObject({ translation: 'пёс', translationSource: 'edited', version: 2 });
    expect(log).toEqual(['update bump']);
  });

  it('archives and unarchives only on a state change, without bumping the item version', async () => {
    const { uow, log, item } = await savedItem();
    const archive = setVocabularyItemArchived({ uow, clock }, true);
    const unarchive = setVocabularyItemArchived({ uow, clock }, false);

    expect((await archive('u1', item.id)).archivedAt).toEqual(clock.now());
    await archive('u1', item.id);
    expect((await unarchive('u1', item.id)).archivedAt).toBeNull();
    await unarchive('u1', item.id);
    expect(log).toEqual(['update keep', 'card suspend', 'update keep', 'card resume']);
    await expect(archive('u2', item.id)).rejects.toThrow(NotFoundError);
  });
});

describe('listVocabulary', () => {
  it('normalizes the query and applies defaults', async () => {
    const queries: unknown[] = [];
    const reader: VocabularyReader = {
      list: async (_userId, query) => {
        queries.push(query);
        return { items: [], total: 0 };
      },
      get: async () => null,
    };
    const list = listVocabulary({ reader });
    await list('u1', { search: '  Pies \t ma  ' });
    await list('u1', { search: '   ', sort: 'due', archived: 'all', limit: 10, offset: 20 });
    expect(queries).toEqual([
      { search: 'Pies ma', kind: null, pos: null, language: null, archived: 'active', sort: 'added', limit: 50, offset: 0 },
      { search: null, kind: null, pos: null, language: null, archived: 'all', sort: 'due', limit: 10, offset: 20 },
    ]);
    await expect(list('u1', { limit: 0 })).rejects.toThrow(ValidationError);
    await expect(list('u1', { offset: -1 })).rejects.toThrow(ValidationError);
  });
});

describe('translation conversion', () => {
  async function convertible(stored: Readonly<{ text: string | null; revision: number }>) {
    const store = memory();
    const run = saveVocabulary({ uow: store.uow, clock, dictionary: { ...noConversion, getSaveSource: async () => ({ lexeme: pies, form: null, translation: null }) } });
    // No dictionary text at save time: the item is `edited`, in Russian.
    const { items } = await run({ userId: 'u1', currentLanguage: 'ru', lexemeId: pies.id, wordFormId: null, mode: 'lemma', translation: 'собака', translationLanguage: 'ru', sourceQuery: null });
    store.log.length = 0;
    const fetches: unknown[] = [];
    const reader: VocabularyReader = {
      list: async () => ({ items: [], total: 0 }),
      get: async (userId, itemId) => (itemId.startsWith(`${userId}:`) ? store.items.get(itemId) ?? null : null),
    };
    const dictionary = {
      getSaveSource: async () => {
        throw new Error('not used');
      },
      getTranslation: async () => stored,
      getOrFetchTranslation: async (input: Readonly<{ language: 'ru' | 'en' | 'uk' }>) => {
        fetches.push(input);
        return { text: 'dog', language: input.language, revision: 2 };
      },
    };
    return { ...store, fetches, item: items[0]!.item, preview: previewTranslation({ reader, dictionary }), confirm: confirmTranslation({ reader, dictionary, uow: store.uow }) };
  }

  it('previews in the current language only, and flags an edited text', async () => {
    const { preview, fetches, item, log } = await convertible({ text: 'dog', revision: 2 });
    await expect(preview({ userId: 'u1', itemId: item.id, currentLanguage: 'ru' })).rejects.toMatchObject({ code: 'already_in_language' });
    await expect(preview({ userId: 'u2', itemId: item.id, currentLanguage: 'en' })).rejects.toThrow(NotFoundError);
    expect(fetches).toEqual([]);

    expect(await preview({ userId: 'u1', itemId: item.id, currentLanguage: 'en' })).toEqual({
      itemId: item.id,
      itemVersion: 1,
      current: { text: 'собака', language: 'ru', source: 'edited' },
      proposal: { text: 'dog', language: 'en', revision: 2 },
      requiresOverwriteConfirmation: true,
    });
    expect(log).toEqual([]);
  });

  it('confirms only an unchanged proposal, with explicit overwrite of an edited text, and never touches the card', async () => {
    const { confirm, item, log } = await convertible({ text: 'dog', revision: 2 });
    const base = { userId: 'u1', itemId: item.id, currentLanguage: 'en', expectedVersion: 1, confirmOverwriteEdited: true, proposal: { text: 'dog', language: 'en', revision: 2 } } as const;

    await expect(confirm({ ...base, userId: 'u2' })).rejects.toThrow(NotFoundError);
    await expect(confirm({ ...base, expectedVersion: 2 })).rejects.toMatchObject({ code: 'item_changed' });
    await expect(confirm({ ...base, currentLanguage: 'uk' })).rejects.toMatchObject({ code: 'translation_language_changed' });
    await expect(confirm({ ...base, proposal: { ...base.proposal, revision: 1 } })).rejects.toMatchObject({ code: 'proposal_changed' });
    await expect(confirm({ ...base, proposal: { ...base.proposal, text: 'hound' } })).rejects.toMatchObject({ code: 'proposal_changed' });
    await expect(confirm({ ...base, confirmOverwriteEdited: false })).rejects.toMatchObject({ code: 'overwrite_confirmation_required' });
    expect(log).toEqual([]);

    expect(await confirm(base)).toMatchObject({ translation: 'dog', translationLanguage: 'en', translationSource: 'generated', version: 2, card: item.card });
    expect(log).toEqual(['update bump']);
  });

  it('refuses a proposal whose dictionary row was invalidated', async () => {
    const { confirm, item } = await convertible({ text: null, revision: 3 });
    await expect(confirm({ userId: 'u1', itemId: item.id, currentLanguage: 'en', expectedVersion: 1, confirmOverwriteEdited: true, proposal: { text: 'dog', language: 'en', revision: 2 } }))
      .rejects.toMatchObject({ code: 'proposal_changed' });
  });
});
