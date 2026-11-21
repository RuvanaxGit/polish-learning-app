import type { DetailsResponse } from '#shared/contracts/dictionary-api';
import { detailsRequestSchema } from '#shared/contracts/dictionary-api';

// Details (plan 4.4, D-40) in the user's current translation language (US-05),
// read from settings. Unknown lexeme → 404. Nothing is written to word_forms.
export default defineApiHandler(async (event): Promise<DetailsResponse> => {
  const { userId } = await requireUser(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  const { lexemeId } = parseRequest(detailsRequestSchema, await readJsonBody(event));
  const { identity, dictionary } = useContainer();
  const { translationLanguage } = await identity.getSettings(userId);
  const result = await dictionary.getDetails({ lexemeId, translationLanguage, userId });
  return toDetailsResponse(translationLanguage, result);
});
