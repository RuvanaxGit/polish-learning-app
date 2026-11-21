import type { LookupResponse } from '#shared/contracts/dictionary-api';
import { lookupRequestSchema } from '#shared/contracts/dictionary-api';

// Search (plan 4.1). The translation language comes from the user's stored
// settings, never from the request (D-46). lookupWord makes at most one
// charged LLM call (D-36); a partial result carries translationsUnavailable.
export default defineApiHandler(async (event): Promise<LookupResponse> => {
  const { userId } = await requireUser(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  const { q } = parseRequest(lookupRequestSchema, await readJsonBody(event));
  const { identity, dictionary } = useContainer();
  const { translationLanguage } = await identity.getSettings(userId);
  const result = await dictionary.lookupWord({ query: q, translationLanguage, userId });
  return toLookupResponse(q, translationLanguage, result);
});
