import type { TranslationLanguage } from '../../../../../shared/contracts/settings';
import { NotFoundError } from '../../../shared/errors';
import type { DictionaryRepository, StoredFormReadings, StoredLexeme } from './ports';

export type GetSaveSourceInput = Readonly<{
  lexemeId: string;
  /** The reading the user picked, for form saves; null for a lemma save. */
  wordFormId: string | null;
  language: TranslationLanguage;
}>;

/** What vocabulary snapshots when it saves an item (D-54). Never calls the LLM. */
export type SaveSource = Readonly<{
  lexeme: StoredLexeme;
  form: StoredFormReadings | null;
  /** The active dictionary translation in the language, or null when absent or invalidated. */
  translation: string | null;
}>;

export function getSaveSource(deps: Readonly<{ repository: DictionaryRepository }>) {
  return async (input: GetSaveSourceInput): Promise<SaveSource> => {
    const lexeme = await deps.repository.findLexeme(input.lexemeId);
    if (!lexeme) {
      throw new NotFoundError('Lexeme not found');
    }
    let form: StoredFormReadings | null = null;
    if (input.wordFormId !== null) {
      // The server resolves every reading of the spelling, not only the picked one (AC-5).
      form = await deps.repository.findFormReadings(input.wordFormId, lexeme.id);
      if (!form) {
        throw new NotFoundError('Word form not found');
      }
    }
    const { text: translation } = await deps.repository.findTranslation(lexeme.id, input.language);
    return { lexeme, form, translation };
  };
}
