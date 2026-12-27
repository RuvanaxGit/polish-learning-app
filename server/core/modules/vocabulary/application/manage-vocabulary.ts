import type { PartOfSpeech } from '../../../../../shared/contracts/dictionary';
import type { TranslationLanguage } from '../../../../../shared/contracts/settings';
import type { Clock } from '../../../shared/clock';
import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors';
import { normalize } from '../../../shared/text';
import { checkNote, checkTranslation, DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT, MAX_SEARCH_LENGTH } from '../domain/item';
import type { ArchiveFilter, ItemKind, VocabularyItem, VocabularyListQuery, VocabularySort } from '../domain/item';
import type { ReviewHistoryEntry } from '../../review/index';
import type { UnitOfWork, VocabularyHistory, VocabularyReader, VocabularyTransaction } from './ports';

// Listing, detail, edit, archive, unarchive, and delete (US-07, US-14).
// Every operation is scoped by the caller's user id; another user's item is
// indistinguishable from a missing one (404).

export type ListVocabularyInput = Readonly<{
  search?: string | null;
  kind?: ItemKind | null;
  pos?: PartOfSpeech | null;
  language?: TranslationLanguage | null;
  archived?: ArchiveFilter;
  sort?: VocabularySort;
  limit?: number;
  offset?: number;
}>;

export type VocabularyPage = Readonly<{ items: readonly VocabularyItem[]; total: number }>;

export function listVocabulary(deps: Readonly<{ reader: VocabularyReader }>) {
  return async (userId: string, input: ListVocabularyInput = {}): Promise<VocabularyPage> => {
    const search = input.search === undefined || input.search === null ? '' : normalize(input.search).display;
    if ([...search].length > MAX_SEARCH_LENGTH) {
      throw new ValidationError('Search is too long', [{ path: 'search', message: `Must be at most ${MAX_SEARCH_LENGTH} characters` }]);
    }
    const limit = input.limit ?? DEFAULT_LIST_LIMIT;
    const offset = input.offset ?? 0;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIST_LIMIT || !Number.isInteger(offset) || offset < 0) {
      throw new ValidationError('Invalid page', [{ path: 'limit', message: `limit must be 1 to ${MAX_LIST_LIMIT}, offset at least 0` }]);
    }
    const query: VocabularyListQuery = {
      search: search === '' ? null : search,
      kind: input.kind ?? null,
      pos: input.pos ?? null,
      language: input.language ?? null,
      archived: input.archived ?? 'active',
      sort: input.sort ?? 'added',
      limit,
      offset,
    };
    return deps.reader.list(userId, query);
  };
}

export function getVocabularyItem(deps: Readonly<{ reader: VocabularyReader }>) {
  return async (userId: string, itemId: string): Promise<VocabularyItem> => {
    const item = await deps.reader.get(userId, itemId);
    if (!item) {
      throw new NotFoundError('Vocabulary item not found');
    }
    return item;
  };
}

async function currentItem(tx: VocabularyTransaction, userId: string, itemId: string): Promise<VocabularyItem> {
  const item = await tx.items.get(userId, itemId);
  if (!item) {
    throw new Error('Locked item not found');
  }
  return item;
}

export type EditVocabularyItemInput = Readonly<{
  userId: string;
  itemId: string;
  expectedVersion: number;
  /** Omitted: unchanged. A changed text is stored exactly and marked `edited` (D-54). */
  translation?: string;
  /** Omitted: unchanged; null clears the note. */
  note?: string | null;
}>;

/** Edits the translation or note (US-07). Never touches the card: review progress is kept. */
export function editVocabularyItem(deps: Readonly<{ uow: UnitOfWork }>) {
  return async (input: EditVocabularyItemInput): Promise<VocabularyItem> => {
    if (input.translation !== undefined) {
      checkTranslation(input.translation);
    }
    if (input.note !== undefined) {
      checkNote(input.note);
    }
    return deps.uow.run(async (tx) => {
      const locked = await tx.items.lock(input.userId, input.itemId);
      if (!locked) {
        throw new NotFoundError('Vocabulary item not found');
      }
      if (locked.version !== input.expectedVersion) {
        throw new ConflictError('item_changed', 'The item has changed');
      }
      const translationChanged = input.translation !== undefined && input.translation !== locked.translation;
      const noteChanged = input.note !== undefined && input.note !== locked.note;
      if (translationChanged || noteChanged) {
        await tx.items.update(input.userId, input.itemId, {
          ...(translationChanged ? { translation: input.translation, translationSource: 'edited' } : {}),
          ...(noteChanged ? { note: input.note } : {}),
        }, true);
      }
      return currentItem(tx, input.userId, input.itemId);
    });
  };
}

/**
 * Archives (suspends the card) or unarchives (resumes it with its FSRS state)
 * an item (US-14). Only a real state change writes: the card version then
 * increases, invalidating review submissions prepared before it (AC-3). The
 * item version is left alone: it guards text edits and conversion only.
 */
export function setVocabularyItemArchived(deps: Readonly<{ uow: UnitOfWork; clock: Clock }>, archived: boolean) {
  return async (userId: string, itemId: string): Promise<VocabularyItem> => deps.uow.run(async (tx) => {
    const locked = await tx.items.lock(userId, itemId);
    if (!locked) {
      throw new NotFoundError('Vocabulary item not found');
    }
    const now = deps.clock.now();
    if (archived && locked.archivedAt === null) {
      await tx.items.update(userId, itemId, { archivedAt: now }, false);
      await tx.cards.suspend({ userId, vocabularyItemId: itemId, now });
    }
    else if (!archived && locked.archivedAt !== null) {
      await tx.items.update(userId, itemId, { archivedAt: null }, false);
      await tx.cards.resume({ userId, vocabularyItemId: itemId, now });
    }
    return currentItem(tx, userId, itemId);
  });
}

/** Deletes the item, its card, and its review logs (US-07). */
export function deleteVocabularyItem(deps: Readonly<{ uow: UnitOfWork }>) {
  return async (userId: string, itemId: string): Promise<void> => {
    const deleted = await deps.uow.run(tx => tx.items.delete(userId, itemId));
    if (!deleted) {
      throw new NotFoundError('Vocabulary item not found');
    }
  };
}

export type VocabularyItemDetail = Readonly<{ item: VocabularyItem; reviews: readonly ReviewHistoryEntry[] }>;

/** The item page (US-11): the item, its card summary, and its reviews from review's public API (D-57). */
export function getVocabularyItemDetail(deps: Readonly<{ reader: VocabularyReader; history: VocabularyHistory }>) {
  return async (userId: string, itemId: string): Promise<VocabularyItemDetail> => {
    const item = await deps.reader.get(userId, itemId);
    if (!item) {
      throw new NotFoundError('Vocabulary item not found');
    }
    return { item, reviews: await deps.history(userId, item.id) };
  };
}
