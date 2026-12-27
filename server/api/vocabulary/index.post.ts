import type { SaveVocabularyResponse } from '#shared/contracts/vocabulary';
import { saveVocabularyRequestSchema } from '#shared/contracts/vocabulary';

// Save a lemma, a form, or both (US-06, D-54). The current language comes from
// settings; the language the user saw is checked against it. Idempotent per
// natural key: 201 when an item was created, 200 when all already existed.
export default defineApiHandler(async (event): Promise<SaveVocabularyResponse> => {
  const { userId } = await requireUser(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  const body = parseRequest(saveVocabularyRequestSchema, await readJsonBody(event));
  const { identity, vocabulary } = useContainer();
  const { translationLanguage } = await identity.getSettings(userId);
  const result = await vocabulary.saveVocabulary({
    userId,
    currentLanguage: translationLanguage,
    lexemeId: body.lexemeId,
    wordFormId: body.wordFormId ?? null,
    mode: body.mode,
    translation: body.translation,
    translationLanguage: body.translationLanguage,
    sourceQuery: body.sourceQuery ?? null,
  });
  setResponseStatus(event, result.items.some(saved => saved.created) ? 201 : 200);
  return toSaveVocabularyResponse(result);
});
