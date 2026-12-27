import type { VocabularyListResponse } from '#shared/contracts/vocabulary';
import { listVocabularyQuerySchema } from '#shared/contracts/vocabulary';

// The caller's saved items with search, filters, sorting, and paging (US-07).
export default defineApiHandler(async (event): Promise<VocabularyListResponse> => {
  const { userId } = await requireUser(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  const query = parseRequest(listVocabularyQuerySchema, getQuery(event));
  return toVocabularyListResponse(await useContainer().vocabulary.listVocabulary(userId, query));
});
