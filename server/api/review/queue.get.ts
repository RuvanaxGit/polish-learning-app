import type { ReviewQueueResponse } from '#shared/contracts/review';
import { reviewQueueQuerySchema } from '#shared/contracts/review';

// Today's counts and the next cards with interval previews (US-08).
// `limit=0` returns counts only, for the dashboard (D-62).
export default defineApiHandler(async (event): Promise<ReviewQueueResponse> => {
  const { userId } = await requireUser(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  const { limit } = parseRequest(reviewQueueQuerySchema, getQuery(event));
  return toReviewQueueResponse(await useContainer().review.getReviewQueue(userId, limit));
});
