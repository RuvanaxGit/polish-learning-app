import type { TranslationLanguage } from '../../../../../shared/contracts/settings';
import { lookupPrompt } from '../../llm/index';
import { normalize } from '../../../shared/text';
import { LLM_MORPH_PROVIDER } from './lookup-word';
import type { DictionaryRepository } from './ports';

// Operator invalidation (plan R2-3): a tombstone on the same row plus a
// revision increment. Never exposed to users; the operator SQL in
// docs/operations.sql (step 3.9) performs the same statements.

/** Invalidates a form's analysis set; the next search regenerates it under the new revision. */
export function invalidateAnalysis(deps: Readonly<{ repository: DictionaryRepository }>) {
  return async (form: string, providerVersion: string = lookupPrompt.version): Promise<number | null> =>
    deps.repository.invalidateLookup(normalize(form).key, LLM_MORPH_PROVIDER, providerVersion);
}

/** Invalidates a lexeme's shared short translation in one language; the next warm search refills it. */
export function invalidateTranslation(deps: Readonly<{ repository: DictionaryRepository }>) {
  return async (lexemeId: string, language: TranslationLanguage): Promise<number | null> =>
    deps.repository.invalidateTranslation(lexemeId, language);
}
