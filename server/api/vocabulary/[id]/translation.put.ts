import type { VocabularyItemResponse } from '#shared/contracts/vocabulary';
import { confirmTranslationRequestSchema, vocabularyItemParamsSchema } from '#shared/contracts/vocabulary';

// Applies a previewed proposal (D-56). Never calls the LLM, never touches the card.
export default defineApiHandler(async (event): Promise<VocabularyItemResponse> => {
  const { userId } = await requireUser(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  const { id } = parseRequest(vocabularyItemParamsSchema, getRouterParams(event));
  const body = parseRequest(confirmTranslationRequestSchema, await readJsonBody(event));
  const { identity, vocabulary } = useContainer();
  const { translationLanguage } = await identity.getSettings(userId);
  const item = await vocabulary.confirmTranslation({
    userId,
    itemId: id,
    currentLanguage: translationLanguage,
    expectedVersion: body.expectedVersion,
    confirmOverwriteEdited: body.confirmOverwriteEdited,
    proposal: body.proposal,
  });
  return toVocabularyItemResponse(item);
});
