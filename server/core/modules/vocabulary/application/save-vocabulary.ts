import type { TranslationLanguage } from '../../../../../shared/contracts/settings';
import type { Clock } from '../../../shared/clock';
import { ConflictError, ValidationError } from '../../../shared/errors';
import { checkSourceQuery, checkTranslation } from '../domain/item';
import type { VocabularyItem } from '../domain/item';
import type { ItemSnapshot, UnitOfWork, VocabularyDictionary } from './ports';

export const SAVE_MODES = ['lemma', 'form', 'both'] as const;
export type SaveMode = typeof SAVE_MODES[number];

export type SaveVocabularyInput = Readonly<{
  userId: string;
  /** The user's current translation language, read from settings by the caller. */
  currentLanguage: TranslationLanguage;
  lexemeId: string;
  /** The reading the user picked; required for `form` and `both`. */
  wordFormId: string | null;
  mode: SaveMode;
  /** The text the user confirmed, stored exactly as sent. */
  translation: string;
  /** The language the user saw when confirming. */
  translationLanguage: TranslationLanguage;
  sourceQuery: string | null;
}>;

/** `created: false` means the item already existed and is returned unchanged (it may be archived). */
export type SavedItem = Readonly<{ item: VocabularyItem; created: boolean }>;

/** Lemma item first, then the form item. */
export type SaveVocabularyResult = Readonly<{ items: readonly SavedItem[] }>;

/**
 * Saves a lemma, a form, or both (US-06, D-54). Each new item gets its card in
 * the same transaction; a repeated save returns the existing item unchanged
 * and never unarchives or replaces it. Never calls the LLM.
 */
export function saveVocabulary(deps: Readonly<{ dictionary: VocabularyDictionary; uow: UnitOfWork; clock: Clock }>) {
  return async (input: SaveVocabularyInput): Promise<SaveVocabularyResult> => {
    checkTranslation(input.translation);
    checkSourceQuery(input.sourceQuery);
    if (input.mode !== 'lemma' && input.wordFormId === null) {
      throw new ValidationError('A word form is required', [{ path: 'wordFormId', message: 'Required to save a form' }]);
    }
    if (input.translationLanguage !== input.currentLanguage) {
      throw new ConflictError('translation_language_changed', 'The translation language has changed');
    }

    const source = await deps.dictionary.getSaveSource({
      lexemeId: input.lexemeId,
      wordFormId: input.mode === 'lemma' ? null : input.wordFormId,
      language: input.currentLanguage,
    });
    const { lexeme, form } = source;

    const common = {
      lexemeId: lexeme.id,
      lemma: lexeme.lemma,
      pos: lexeme.pos,
      discriminator: lexeme.discriminator,
      translation: input.translation,
      translationLanguage: input.currentLanguage,
      translationSource: source.translation === input.translation ? 'generated' : 'edited',
      sourceQuery: input.sourceQuery,
    } as const;
    const lemmaSnapshot: ItemSnapshot = { ...common, kind: 'lemma', wordFormId: null, frontText: lexeme.lemma, formKey: null, formTags: null };

    const snapshots: ItemSnapshot[] = [];
    if (input.mode !== 'form') {
      snapshots.push(lemmaSnapshot);
    }
    if (form) {
      if (form.formKey === lexeme.lemmaKey) {
        // A form spelled like its lemma (`dom` as accusative) is the lemma item: a second card would duplicate it.
        if (snapshots.length === 0) {
          snapshots.push(lemmaSnapshot);
        }
      }
      else {
        snapshots.push({ ...common, kind: 'form', wordFormId: form.id, frontText: form.form, formKey: form.formKey, formTags: form.readings });
      }
    }

    const now = deps.clock.now();
    return deps.uow.run(async (tx) => {
      const items: SavedItem[] = [];
      // Lemma before form in every save, so concurrent saves lock in one order (D-57).
      for (const snapshot of snapshots) {
        const insertedId = await tx.items.insertIfAbsent(input.userId, snapshot);
        if (insertedId !== null) {
          await tx.cards.create({ userId: input.userId, vocabularyItemId: insertedId, now });
        }
        const id = insertedId ?? await tx.items.findIdByNaturalKey(input.userId, snapshot.kind, snapshot.lexemeId, snapshot.formKey);
        const item = id === null ? null : await tx.items.get(input.userId, id);
        if (!item) {
          // Only possible if a concurrent delete removed the conflicting item; the client may retry.
          throw new Error('Saved item not found');
        }
        items.push({ item, created: insertedId !== null });
      }
      return { items };
    });
  };
}
