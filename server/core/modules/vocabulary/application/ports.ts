import type { Discriminator, GrammaticalTags, PartOfSpeech } from '../../../../../shared/contracts/dictionary';
import type { TranslationLanguage } from '../../../../../shared/contracts/settings';
import type { DictionaryModule } from '../../dictionary/index';
import type { CardLifecycleInput, ReviewHistoryEntry } from '../../review/index';
import type { ItemKind, TranslationSource, VocabularyItem, VocabularyListQuery } from '../domain/item';

// Ports of the vocabulary module (D-57). Vocabulary writes only
// `vocabulary_items`; it changes cards only through review's lifecycle
// functions, bound to the same transaction by the UnitOfWork.

/** Dictionary reads for snapshots (save) and conversion proposals (D-56). */
export type VocabularyDictionary = Pick<DictionaryModule, 'getSaveSource' | 'getTranslation' | 'getOrFetchTranslation'>;

export type ItemSnapshot = Readonly<{
  kind: ItemKind;
  lexemeId: string;
  wordFormId: string | null;
  frontText: string;
  lemma: string;
  pos: PartOfSpeech;
  discriminator: Discriminator;
  formKey: string | null;
  formTags: readonly GrammaticalTags[] | null;
  translation: string;
  translationLanguage: TranslationLanguage;
  translationSource: TranslationSource;
  sourceQuery: string | null;
}>;

/** The fields of a locked item that the use cases decide on. */
export type LockedItem = Readonly<{
  id: string;
  version: number;
  archivedAt: Date | null;
  translation: string;
  translationSource: TranslationSource;
  note: string | null;
}>;

export type ItemChanges = Readonly<{
  translation?: string;
  translationLanguage?: TranslationLanguage;
  translationSource?: TranslationSource;
  note?: string | null;
  archivedAt?: Date | null;
}>;

/** `vocabulary_items` access inside one transaction. Every method is scoped by user. */
export interface ItemStore {
  /** Inserts unless the natural key exists (D-54); returns the new id, or null on a duplicate. */
  insertIfAbsent(userId: string, snapshot: ItemSnapshot): Promise<string | null>;
  findIdByNaturalKey(userId: string, kind: ItemKind, lexemeId: string, formKey: string | null): Promise<string | null>;
  /** Locks the item row (lock order: item → card, D-57). */
  lock(userId: string, itemId: string): Promise<LockedItem | null>;
  /** `bumpVersion`: the change invalidates an `expectedVersion` (edits and conversion). */
  update(userId: string, itemId: string, changes: ItemChanges, bumpVersion: boolean): Promise<void>;
  /** Deletes the item; its card and logs follow by cascade. */
  delete(userId: string, itemId: string): Promise<boolean>;
  get(userId: string, itemId: string): Promise<VocabularyItem | null>;
}

/** Review's card functions, bound to the open transaction. */
export type ItemCards = Readonly<{
  create: (input: CardLifecycleInput) => Promise<void>;
  suspend: (input: CardLifecycleInput) => Promise<boolean>;
  resume: (input: CardLifecycleInput) => Promise<boolean>;
}>;

export type VocabularyTransaction = Readonly<{ items: ItemStore; cards: ItemCards }>;

/** One database transaction for item and card changes (ARCHITECTURE section 4, D-57). */
export interface UnitOfWork {
  run<T>(work: (tx: VocabularyTransaction) => Promise<T>): Promise<T>;
}

export interface VocabularyReader {
  list(userId: string, query: VocabularyListQuery): Promise<Readonly<{ items: readonly VocabularyItem[]; total: number }>>;
  get(userId: string, itemId: string): Promise<VocabularyItem | null>;
}

/** Review's item history (US-11), from its public API. */
export type VocabularyHistory = (userId: string, vocabularyItemId: string) => Promise<readonly ReviewHistoryEntry[]>;
