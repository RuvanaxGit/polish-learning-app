import type { VocabularyItemDetailResponse } from '#shared/contracts/vocabulary';
import { vocabularyItemParamsSchema } from '#shared/contracts/vocabulary';

// The item page (US-11): the item, its card, and its review history.
export default defineApiHandler(async (event): Promise<VocabularyItemDetailResponse> => {
  const { userId } = await requireUser(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  const { id } = parseRequest(vocabularyItemParamsSchema, getRouterParams(event));
  return toVocabularyItemDetailResponse(await useContainer().vocabulary.getVocabularyItemDetail(userId, id));
});
