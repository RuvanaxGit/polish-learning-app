import type { TranslationPreviewResponse } from '#shared/contracts/vocabulary';
import { translationPreviewRequestSchema, vocabularyItemParamsSchema } from '#shared/contracts/vocabulary';

// Proposed translation in the current settings language (D-56). A cache miss
// makes one short_translation call through the gateway (lookup quota), hence
// POST. Never changes the item.
export default defineApiHandler(async (event): Promise<TranslationPreviewResponse> => {
  const { userId } = await requireUser(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  const { id } = parseRequest(vocabularyItemParamsSchema, getRouterParams(event));
  parseRequest(translationPreviewRequestSchema, await readJsonBody(event));
  const { identity, vocabulary } = useContainer();
  const { translationLanguage } = await identity.getSettings(userId);
  return toTranslationPreviewResponse(await vocabulary.previewTranslation({ userId, itemId: id, currentLanguage: translationLanguage }));
});
