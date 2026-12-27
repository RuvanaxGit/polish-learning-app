import type { TranslationLanguage } from '../../../../../shared/contracts/settings';
import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors';
import { checkTranslation } from '../domain/item';
import type { TranslationSource, VocabularyItem } from '../domain/item';
import type { UnitOfWork, VocabularyDictionary, VocabularyReader } from './ports';

// Converting an item's translation into the current settings language
// (US-07, D-56, plan 5.F). The proposal is the dictionary's active
// `lexeme_translations` row, identified by lexeme, language, and revision.

export type TranslationProposal = Readonly<{ text: string; language: TranslationLanguage; revision: number }>;

export type TranslationPreview = Readonly<{
  itemId: string;
  itemVersion: number;
  current: Readonly<{ text: string; language: TranslationLanguage; source: TranslationSource }>;
  proposal: TranslationProposal;
  /** The current text was edited by the user: confirming replaces it (US-07). */
  requiresOverwriteConfirmation: boolean;
}>;

export type PreviewTranslationInput = Readonly<{
  userId: string;
  itemId: string;
  /** The user's current translation language, read from settings by the caller. */
  currentLanguage: TranslationLanguage;
}>;

/**
 * Shows the proposed translation. A cached translation costs nothing; a miss
 * makes one `short_translation` call through the gateway (lookup quota).
 * Never changes the item.
 */
export function previewTranslation(deps: Readonly<{ reader: VocabularyReader; dictionary: VocabularyDictionary }>) {
  return async (input: PreviewTranslationInput): Promise<TranslationPreview> => {
    const item = await deps.reader.get(input.userId, input.itemId);
    if (!item) {
      throw new NotFoundError('Vocabulary item not found');
    }
    if (item.translationLanguage === input.currentLanguage) {
      throw new ConflictError('already_in_language', 'The item is already in this language');
    }
    const proposal = await deps.dictionary.getOrFetchTranslation({ lexemeId: item.lexemeId, language: input.currentLanguage, userId: input.userId });
    return {
      itemId: item.id,
      itemVersion: item.version,
      current: { text: item.translation, language: item.translationLanguage, source: item.translationSource },
      proposal: { text: proposal.text, language: proposal.language, revision: proposal.revision },
      requiresOverwriteConfirmation: item.translationSource === 'edited',
    };
  };
}

export type ConfirmTranslationInput = Readonly<{
  userId: string;
  itemId: string;
  currentLanguage: TranslationLanguage;
  expectedVersion: number;
  confirmOverwriteEdited: boolean;
  proposal: TranslationProposal;
}>;

/**
 * Applies a previewed proposal. Never calls the LLM and never touches the
 * card. The dictionary row is read once, before the item transaction, and not
 * re-read inside it (AC-2): an invalidation between that read and the update
 * is not detected, an accepted MVP limitation (R-33).
 */
export function confirmTranslation(deps: Readonly<{ reader: VocabularyReader; dictionary: VocabularyDictionary; uow: UnitOfWork }>) {
  return async (input: ConfirmTranslationInput): Promise<VocabularyItem> => {
    checkTranslation(input.proposal.text);
    if (!Number.isInteger(input.proposal.revision) || input.proposal.revision < 0) {
      throw new ValidationError('Invalid proposal', [{ path: 'proposal.revision', message: 'Must be a non-negative integer' }]);
    }
    // The lexeme of an item never changes, so this unlocked read only finds it.
    const found = await deps.reader.get(input.userId, input.itemId);
    if (!found) {
      throw new NotFoundError('Vocabulary item not found');
    }
    const stored = await deps.dictionary.getTranslation({ lexemeId: found.lexemeId, language: input.proposal.language });

    return deps.uow.run(async (tx) => {
      const locked = await tx.items.lock(input.userId, input.itemId);
      if (!locked) {
        throw new NotFoundError('Vocabulary item not found');
      }
      if (locked.version !== input.expectedVersion) {
        throw new ConflictError('item_changed', 'The item has changed');
      }
      if (input.proposal.language !== input.currentLanguage) {
        throw new ConflictError('translation_language_changed', 'The translation language has changed');
      }
      if (stored.text !== input.proposal.text || stored.revision !== input.proposal.revision) {
        throw new ConflictError('proposal_changed', 'The proposed translation has changed');
      }
      if (locked.translationSource === 'edited' && !input.confirmOverwriteEdited) {
        throw new ConflictError('overwrite_confirmation_required', 'Replacing an edited translation needs confirmation');
      }
      await tx.items.update(input.userId, input.itemId, {
        translation: input.proposal.text,
        translationLanguage: input.proposal.language,
        translationSource: 'generated',
      }, true);
      const item = await tx.items.get(input.userId, input.itemId);
      if (!item) {
        throw new Error('Locked item not found');
      }
      return item;
    });
  };
}
