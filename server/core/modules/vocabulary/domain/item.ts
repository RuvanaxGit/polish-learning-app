import type { Discriminator, GrammaticalTags, PartOfSpeech } from '../../../../../shared/contracts/dictionary';
import type { TranslationLanguage } from '../../../../../shared/contracts/settings';
import { ValidationError } from '../../../shared/errors';
import type { CardState } from '../../review/index';

// Saved vocabulary items (D-54). An item is a snapshot: everything shown in
// lists and on cards is copied at save time, never read from the dictionary.

export const ITEM_KINDS = ['lemma', 'form'] as const;
export type ItemKind = typeof ITEM_KINDS[number];

export const TRANSLATION_SOURCES = ['generated', 'edited'] as const;
export type TranslationSource = typeof TRANSLATION_SOURCES[number];

/** Limits in code points, as the database checks them (`char_length`). */
export const MAX_TRANSLATION_LENGTH = 300;
export const MAX_NOTE_LENGTH = 1000;
export const MAX_SOURCE_QUERY_LENGTH = 300;
export const MAX_SEARCH_LENGTH = 100;
export const MAX_LIST_LIMIT = 100;
export const DEFAULT_LIST_LIMIT = 50;

/** The item's card as vocabulary shows it (read-only; review owns the card). */
export type CardSummary = Readonly<{
  id: string;
  state: CardState;
  dueAt: Date;
  reps: number;
  lapses: number;
  lastReviewAt: Date | null;
  /** The card version a review submission must name (D-55). */
  version: number;
  suspended: boolean;
}>;

export type VocabularyItem = Readonly<{
  id: string;
  kind: ItemKind;
  lexemeId: string;
  wordFormId: string | null;
  frontText: string;
  lemma: string;
  pos: PartOfSpeech;
  discriminator: Discriminator;
  formKey: string | null;
  /** Form items: every known reading of the spelling (AC-5); null for lemma items. */
  formTags: readonly GrammaticalTags[] | null;
  translation: string;
  translationLanguage: TranslationLanguage;
  translationSource: TranslationSource;
  note: string | null;
  sourceQuery: string | null;
  version: number;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  card: CardSummary;
}>;

export const VOCABULARY_SORTS = ['added', 'due', 'alphabetical'] as const;
export type VocabularySort = typeof VOCABULARY_SORTS[number];

export const ARCHIVE_FILTERS = ['active', 'archived', 'all'] as const;
export type ArchiveFilter = typeof ARCHIVE_FILTERS[number];

/**
 * A validated list query (US-07). Sorts: `added` newest first, `due` soonest
 * first, `alphabetical` in Polish order. `archived: 'active'` is the default
 * list; archived items appear only with the filter (US-14).
 */
export type VocabularyListQuery = Readonly<{
  /** Matched against the Polish text and the translation; NFC, trimmed, single spaces. */
  search: string | null;
  kind: ItemKind | null;
  pos: PartOfSpeech | null;
  language: TranslationLanguage | null;
  archived: ArchiveFilter;
  sort: VocabularySort;
  limit: number;
  offset: number;
}>;

function codePoints(text: string): number {
  return [...text].length;
}

/** The confirmed text is stored exactly as sent: only length and blank checks (D-54). */
export function checkTranslation(translation: string): void {
  if (translation.trim() === '' || codePoints(translation) > MAX_TRANSLATION_LENGTH) {
    throw new ValidationError('Invalid translation', [{ path: 'translation', message: `Must be 1 to ${MAX_TRANSLATION_LENGTH} characters and not blank` }]);
  }
}

export function checkNote(note: string | null): void {
  if (note !== null && codePoints(note) > MAX_NOTE_LENGTH) {
    throw new ValidationError('Invalid note', [{ path: 'note', message: `Must be at most ${MAX_NOTE_LENGTH} characters` }]);
  }
}

export function checkSourceQuery(sourceQuery: string | null): void {
  if (sourceQuery !== null && (sourceQuery === '' || codePoints(sourceQuery) > MAX_SOURCE_QUERY_LENGTH)) {
    throw new ValidationError('Invalid source query', [{ path: 'sourceQuery', message: `Must be 1 to ${MAX_SOURCE_QUERY_LENGTH} characters` }]);
  }
}
