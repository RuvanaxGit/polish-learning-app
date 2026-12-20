import type { LlmUsageResponse } from '#shared/contracts/llm-usage';

// The caller's AI usage in the current UTC day (plan P-6). Read only.
export default defineApiHandler(async (event): Promise<LlmUsageResponse> => {
  const { userId } = await requireUser(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return toLlmUsageResponse(await useContainer().llm.getUsageSummary(userId));
});
