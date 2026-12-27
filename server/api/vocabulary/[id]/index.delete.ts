import { vocabularyItemParamsSchema } from '#shared/contracts/vocabulary';

// Deletes the item, its card, and its review logs (US-07). 204 without a body.
export default defineApiHandler(async (event): Promise<null> => {
  const { userId } = await requireUser(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  const { id } = parseRequest(vocabularyItemParamsSchema, getRouterParams(event));
  await useContainer().vocabulary.deleteVocabularyItem(userId, id);
  setResponseStatus(event, 204);
  return null;
});
