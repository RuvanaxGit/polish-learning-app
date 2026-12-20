import type { DetailsResponse, LexemeSummary, LookupResponse } from '../../shared/contracts/dictionary-api';
import type { TranslationLanguage } from '../../shared/contracts/settings';
import type { GetDetailsResult, LookupWordResult, StoredLexeme } from '../core/modules/dictionary/index';

// Maps dictionary use-case results to the HTTP contracts. Fields are copied
// explicitly so internal data (natural keys, revisions, cache provenance)
// never reaches the client by accident.

function lexemeSummary(lexeme: StoredLexeme): LexemeSummary {
  return { id: lexeme.id, lemma: lexeme.lemma, pos: lexeme.pos, discriminator: lexeme.discriminator };
}

/** `input` is the `q` that was sent; `language` the user's translation language used for the search. */
export function toLookupResponse(input: string, language: TranslationLanguage, result: LookupWordResult): LookupResponse {
  const base = { query: { input, normalized: result.query.display }, translationLanguage: language, source: 'ai' } as const;
  if (result.status === 'no_result') {
    // Rejected locally (no Latin letter) or refused by the model: nothing to show.
    return { ...base, status: 'no_result', isPolish: false, suggestion: null, analyses: [], translationsUnavailable: null };
  }
  const analyses = result.analyses.map(analysis => ({
    rank: analysis.rank,
    wordFormId: analysis.wordForm.id,
    form: analysis.wordForm.form,
    tags: { ...analysis.wordForm.tags },
    isLemma: analysis.isLemma,
    lexeme: lexemeSummary(analysis.lexeme),
    translation: analysis.translation === null ? null : { text: analysis.translation, language },
  }));
  const unavailable = result.translationsUnavailable;
  return {
    ...base,
    status: analyses.length > 0 ? 'ok' : 'no_result',
    isPolish: result.isPolish,
    suggestion: result.suggestion,
    analyses,
    translationsUnavailable: unavailable === null
      ? null
      : { code: unavailable.code, ...(unavailable.resetsAt === undefined ? {} : { resetsAt: unavailable.resetsAt }) },
  };
}

/** `language` is the user's translation language the details were requested in (US-05). */
export function toDetailsResponse(language: TranslationLanguage, result: GetDetailsResult): DetailsResponse {
  const common = { lexeme: lexemeSummary(result.lexeme), language, source: 'ai', detailsId: result.cacheId } as const;
  return result.status === 'ok'
    ? { status: 'ok', ...common, details: result.details }
    : { status: 'no_details', ...common };
}
