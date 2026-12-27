import type { VocabularyItemResponse } from '#shared/contracts/vocabulary';
import { updateVocabularyItemRequestSchema, vocabularyItemParamsSchema } from '#shared/contracts/vocabulary';

// Archive or unarchive (US-14), or edit the translation or note (US-07). The
// schema admits exactly one of the two, so each request runs one use case.
export default defineApiHandler(async (event): Promise<VocabularyItemResponse> => {
  const { userId } = await requireUser(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  const { id } = parseRequest(vocabularyItemParamsSchema, getRouterParams(event));
  const body = parseRequest(updateVocabularyItemRequestSchema, await readJsonBody(event));
  const { vocabulary } = useContainer();
  if (body.action === 'archive') {
    const setArchived = body.archived ? vocabulary.archiveVocabularyItem : vocabulary.unarchiveVocabularyItem;
    return toVocabularyItemResponse(await setArchived(userId, id));
  }
  const { action: _action, ...edit } = body;
  return toVocabularyItemResponse(await vocabulary.editVocabularyItem({ userId, itemId: id, ...edit }));
});
