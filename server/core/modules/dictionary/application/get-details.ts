import type { Details } from '../../../../../shared/contracts/details';
import { NotFoundError } from '../../../shared/errors';
import { parseLanguage } from './lookup-word';
import type { DictionaryLlm, DictionaryRepository, StoredLexeme } from './ports';

export type GetDetailsInput = Readonly<{
  lexemeId: string;
  /** The user's CURRENT translation language (US-05), from the caller; validated here. */
  translationLanguage: string;
  userId: string;
}>;

export type GetDetailsResult
  = | Readonly<{ status: 'ok'; lexeme: StoredLexeme; details: Details; source: 'cache' | 'provider' | 'deduplicated'; cacheId: string }>
    | Readonly<{ status: 'refused'; lexeme: StoredLexeme; cacheId: string }>;

/**
 * Details (plan 4.4, D-40). The gateway input is the lexeme's natural key
 * (lemma key, part of speech, discriminator), not its uuid, so cache entries
 * survive lexeme merges. The details v2 prompt variant follows the part of
 * speech. Nothing is written to word_forms (plan P-5) and user data is never
 * touched.
 */
export function getDetails(deps: Readonly<{ repository: DictionaryRepository; llm: DictionaryLlm }>) {
  return async (input: GetDetailsInput): Promise<GetDetailsResult> => {
    const language = parseLanguage(input.translationLanguage);
    const lexeme = await deps.repository.findLexeme(input.lexemeId);
    if (!lexeme) {
      throw new NotFoundError('lexeme not found');
    }

    const result = await deps.llm.details(
      { lemma: lexeme.lemmaKey, pos: lexeme.pos, discriminator: lexeme.discriminator, language },
      { userId: input.userId },
    );
    if (result.kind === 'refusal') {
      return { status: 'refused', lexeme, cacheId: result.cacheId };
    }
    return { status: 'ok', lexeme, details: result.value, source: result.source, cacheId: result.cacheId };
  };
}
