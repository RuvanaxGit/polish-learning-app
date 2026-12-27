// Public API of the vocabulary module (ARCHITECTURE.md section 4; D-54, D-57).
// Step 4.3: save, list, detail, edit, archive, unarchive, delete; step 4.4:
// translation conversion (D-56); step 4.5: item detail with review history.
// The caller passes the user's current translation language (read from
// identity's settings), so vocabulary does not depend on identity.
import type { Database } from '../../db/client';
import type { Clock } from '../../shared/clock';
import type { CardLifecycle } from '../review/index';
import { confirmTranslation, previewTranslation } from './application/convert-translation';
import { deleteVocabularyItem, editVocabularyItem, getVocabularyItem, getVocabularyItemDetail, listVocabulary, setVocabularyItemArchived } from './application/manage-vocabulary';
import type { VocabularyDictionary, VocabularyHistory } from './application/ports';
import { saveVocabulary } from './application/save-vocabulary';
import { createCardContentReader } from './infrastructure/card-content-reader';
import { createVocabularyReader } from './infrastructure/card-read-queries';
import { createDrizzleUnitOfWork } from './infrastructure/drizzle-unit-of-work';

export type { ConfirmTranslationInput, PreviewTranslationInput, TranslationPreview, TranslationProposal } from './application/convert-translation';
export type { EditVocabularyItemInput, ListVocabularyInput, VocabularyItemDetail, VocabularyPage } from './application/manage-vocabulary';
/** Review's card-content port, implemented here and wired by the container (D-57). */
export { createCardContentReader };
export type { VocabularyDictionary } from './application/ports';
export type { SavedItem, SaveMode, SaveVocabularyInput, SaveVocabularyResult } from './application/save-vocabulary';
export { SAVE_MODES } from './application/save-vocabulary';
export type { ArchiveFilter, CardSummary, ItemKind, TranslationSource, VocabularyItem, VocabularySort } from './domain/item';
export { ARCHIVE_FILTERS, ITEM_KINDS, MAX_LIST_LIMIT, MAX_NOTE_LENGTH, MAX_SEARCH_LENGTH, MAX_SOURCE_QUERY_LENGTH, MAX_TRANSLATION_LENGTH, VOCABULARY_SORTS } from './domain/item';

export type VocabularyModule = ReturnType<typeof createVocabularyModule>;

export function createVocabularyModule(deps: Readonly<{ db: Database; dictionary: VocabularyDictionary; cards: CardLifecycle; history: VocabularyHistory; clock: Clock }>) {
  const uow = createDrizzleUnitOfWork(deps.db, deps.cards);
  const reader = createVocabularyReader(deps.db);
  return {
    saveVocabulary: saveVocabulary({ dictionary: deps.dictionary, uow, clock: deps.clock }),
    listVocabulary: listVocabulary({ reader }),
    getVocabularyItem: getVocabularyItem({ reader }),
    getVocabularyItemDetail: getVocabularyItemDetail({ reader, history: deps.history }),
    editVocabularyItem: editVocabularyItem({ uow }),
    archiveVocabularyItem: setVocabularyItemArchived({ uow, clock: deps.clock }, true),
    unarchiveVocabularyItem: setVocabularyItemArchived({ uow, clock: deps.clock }, false),
    deleteVocabularyItem: deleteVocabularyItem({ uow }),
    previewTranslation: previewTranslation({ reader, dictionary: deps.dictionary }),
    confirmTranslation: confirmTranslation({ reader, dictionary: deps.dictionary, uow }),
  };
}
