import { translationLanguageSchema } from '../../../../../shared/contracts/settings';
import type { TranslationLanguage } from '../../../../../shared/contracts/settings';
import { LlmFailedError, LlmUnavailableError, QuotaExceededError, ValidationError } from '../../../shared/errors';
import type { NormalizedText } from '../../../shared/text';
import { lookupPrompt, shortTranslationPrompt } from '../../llm/index';
import { compareLexemeKeys, projectLookupOutput } from '../domain/projection';
import { checkQuery } from '../domain/query';
import type { DictionaryLlm, DictionaryRepository, StoredAnalysis, StoredLexeme, StoredLookup } from './ports';

/** Provider of LLM analyses in morph_lookups; the provider version is the lookup prompt version (plan 4.1). */
export const LLM_MORPH_PROVIDER = 'llm';

export type TranslationsUnavailable = Readonly<{ code: 'quota_exceeded' | 'llm_unavailable' | 'llm_failed'; resetsAt?: string }>;

export type LookupWordResult
  = | Readonly<{ status: 'no_result'; reason: 'not_a_candidate' | 'refused'; query: NormalizedText }>
    | Readonly<{
      status: 'ok';
      query: NormalizedText;
      isPolish: boolean;
      suggestion: string | null;
      analyses: readonly Readonly<{
        rank: number;
        lexeme: StoredLexeme;
        wordForm: StoredAnalysis['wordForm'];
        /** The searched text is the dictionary form (form key = lemma key). */
        isLemma: boolean;
        /** Null when no translation exists in the language (a later warm search may fetch it). */
        translation: string | null;
      }>[];
      /** Set when missing translations could not be fetched in this request (US-12). */
      translationsUnavailable: TranslationsUnavailable | null;
    }>;

export type LookupWordInput = Readonly<{
  query: string;
  /** From the caller (the API handler reads the user's settings); validated here. */
  translationLanguage: string;
  /** From the authenticated session, never from the request body (AGENTS.md rule 4). */
  userId: string;
}>;

function present(query: NormalizedText, lookup: StoredLookup, translationsUnavailable: TranslationsUnavailable | null): LookupWordResult {
  return {
    status: 'ok',
    query,
    isPolish: lookup.isPolish,
    suggestion: lookup.suggestion,
    analyses: lookup.analyses.map(analysis => ({
      rank: analysis.rank,
      lexeme: analysis.lexeme,
      wordForm: analysis.wordForm,
      isLemma: analysis.wordForm.formKey === analysis.lexeme.lemmaKey,
      translation: analysis.translation,
    })),
    translationsUnavailable,
  };
}

function unavailable(error: unknown): TranslationsUnavailable | null {
  if (error instanceof QuotaExceededError) {
    return { code: 'quota_exceeded', resetsAt: error.resetsAt.toISOString() };
  }
  if (error instanceof LlmUnavailableError) {
    return { code: 'llm_unavailable' };
  }
  if (error instanceof LlmFailedError) {
    return { code: 'llm_failed' };
  }
  return null;
}

export function parseLanguage(value: string): TranslationLanguage {
  const parsed = translationLanguageSchema.safeParse(value);
  if (!parsed.success) {
    throw new ValidationError('Invalid translation language', [{ path: 'translationLanguage', message: 'Unsupported language' }]);
  }
  return parsed.data;
}

/**
 * Search (plan 4.1, R2-1). Answers come from the projections (I4). A search
 * makes at most ONE charged LLM call (I5, owner condition D-36):
 * - cold form (no active analysis set): one `lookup` call, projected in the
 *   dictionary's own transaction; translations still missing afterwards (the
 *   adoption race of I2, or tombstoned translations) are returned as null,
 *   never fetched in the same request;
 * - warm form: no analysis call; one `short_translation` call for the
 *   lexemes without an active translation in the language, if any.
 */
export function lookupWord(deps: Readonly<{ repository: DictionaryRepository; llm: DictionaryLlm }>) {
  const { repository, llm } = deps;
  const providerVersion = lookupPrompt.version;

  async function read(formKey: string, language: TranslationLanguage) {
    return repository.findLookup(formKey, LLM_MORPH_PROVIDER, providerVersion, language);
  }

  async function warm(query: NormalizedText, lookup: StoredLookup, language: TranslationLanguage, userId: string): Promise<LookupWordResult> {
    const missing = new Map<string, StoredAnalysis>();
    for (const analysis of lookup.analyses) {
      if (analysis.translation === null) {
        missing.set(analysis.lexeme.id, analysis);
      }
    }
    if (missing.size === 0) {
      return present(query, lookup, null);
    }

    // Sorted by natural key, so the same set of lexemes always has the same cache key.
    const lexemes = [...missing.values()].map(analysis => analysis.lexeme).sort(compareLexemeKeys);
    const revisions = new Map([...missing.values()].map(analysis => [analysis.lexeme.id, analysis.translationRevision]));
    let result;
    try {
      result = await llm.shortTranslation({
        language,
        lexemes: lexemes.map(lexeme => ({ lemma: lexeme.lemmaKey, pos: lexeme.pos, discriminator: lexeme.discriminator, revision: revisions.get(lexeme.id) ?? 0 })),
      }, { userId });
    }
    catch (error) {
      // Cached analyses keep working when translations can't be fetched (US-12).
      const reason = unavailable(error);
      if (reason === null) {
        throw error;
      }
      return present(query, lookup, reason);
    }
    if (result.kind === 'refusal') {
      return present(query, lookup, { code: 'llm_failed' });
    }

    const { cacheId, value } = result;
    await repository.saveTranslations(value.items.flatMap((item) => {
      const lexeme = lexemes[item.index];
      return lexeme ? [{ lexemeId: lexeme.id, language, text: item.shortTranslation, revision: revisions.get(lexeme.id) ?? 0, sourceVersion: shortTranslationPrompt.version, llmCacheId: cacheId }] : [];
    }));
    const after = await read(query.key, language);
    return after.kind === 'active' ? present(query, after.lookup, null) : present(query, lookup, null);
  }

  async function cold(query: NormalizedText, revision: number, language: TranslationLanguage, userId: string): Promise<LookupWordResult> {
    const result = await llm.lookup({ key: query.key, language, morphRevision: revision }, { userId });
    if (result.kind === 'refusal') {
      return { status: 'no_result', reason: 'refused', query };
    }

    await repository.projectLookup({
      projected: projectLookupOutput(query.key, result.value),
      provider: LLM_MORPH_PROVIDER,
      providerVersion,
      revision,
      language,
      llmCacheId: result.cacheId,
    });
    const after = await read(query.key, language);
    // Invalidated again while this request ran: the next request regenerates under the new revision.
    if (after.kind !== 'active') {
      throw new LlmFailedError('projection_stale');
    }
    // No second (short_translation) call here: missing translations stay null (D-36).
    return present(query, after.lookup, null);
  }

  return async (input: LookupWordInput): Promise<LookupWordResult> => {
    const language = parseLanguage(input.translationLanguage);
    const check = checkQuery(input.query);
    if (check.kind === 'invalid') {
      throw new ValidationError('Invalid query', [{ path: 'q', message: 'Enter 1 to 100 characters' }]);
    }
    if (check.kind === 'not_a_candidate') {
      return { status: 'no_result', reason: 'not_a_candidate', query: check.query };
    }

    const stored = await read(check.query.key, language);
    return stored.kind === 'active'
      ? warm(check.query, stored.lookup, language, input.userId)
      : cold(check.query, stored.revision, language, input.userId);
  };
}
