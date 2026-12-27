import type { TranslationLanguage } from '../../../../../shared/contracts/settings';
import { LlmFailedError, NotFoundError } from '../../../shared/errors';
import { shortTranslationPrompt } from '../../llm/index';
import type { DictionaryLlm, DictionaryRepository, StoredTranslation } from './ports';

/** An active short translation; lexeme, language, and revision identify the text (D-56). */
export type ActiveTranslation = Readonly<{ text: string; language: TranslationLanguage; revision: number }>;

export type TranslationInput = Readonly<{ lexemeId: string; language: TranslationLanguage }>;

/** Reads the stored translation without any LLM call (conversion confirm, D-56). */
export function getTranslation(deps: Readonly<{ repository: DictionaryRepository }>) {
  return (input: TranslationInput): Promise<StoredTranslation> => deps.repository.findTranslation(input.lexemeId, input.language);
}

/**
 * Returns the active translation, or makes one `short_translation` call
 * through the gateway (cache, quota in the lookup bucket, ledger) and reads
 * the stored row again, as a warm search does (plan 5.F). Quota, unavailable,
 * and failure errors propagate; a model refusal is a failure here, since the
 * caller has nothing to show without a text.
 */
export function getOrFetchTranslation(deps: Readonly<{ repository: DictionaryRepository; llm: DictionaryLlm }>) {
  return async (input: TranslationInput & Readonly<{ userId: string }>): Promise<ActiveTranslation> => {
    const stored = await deps.repository.findTranslation(input.lexemeId, input.language);
    if (stored.text !== null) {
      return { text: stored.text, language: input.language, revision: stored.revision };
    }
    const lexeme = await deps.repository.findLexeme(input.lexemeId);
    if (!lexeme) {
      throw new NotFoundError('Lexeme not found');
    }

    const result = await deps.llm.shortTranslation({
      language: input.language,
      lexemes: [{ lemma: lexeme.lemmaKey, pos: lexeme.pos, discriminator: lexeme.discriminator, revision: stored.revision }],
    }, { userId: input.userId });
    if (result.kind === 'refusal') {
      throw new LlmFailedError('refusal');
    }
    const item = result.value.items.find(entry => entry.index === 0);
    if (!item) {
      throw new LlmFailedError('missing_item');
    }
    // Writes only if the row is absent or a tombstone of this revision (R2-3).
    await deps.repository.saveTranslations([{
      lexemeId: lexeme.id,
      language: input.language,
      text: item.shortTranslation,
      revision: stored.revision,
      sourceVersion: shortTranslationPrompt.version,
      llmCacheId: result.cacheId,
    }]);

    const after = await deps.repository.findTranslation(lexeme.id, input.language);
    if (after.text === null) {
      // Invalidated again while this request ran; the next preview fetches at the new revision.
      throw new LlmFailedError('translation_stale');
    }
    return { text: after.text, language: input.language, revision: after.revision };
  };
}
