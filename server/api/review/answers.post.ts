import type { AnswerReviewResponse } from '#shared/contracts/review';
import { answerReviewRequestSchema } from '#shared/contracts/review';

// Records a rating (US-08, D-55): idempotent per submission, refusals are 409.
export default defineApiHandler(async (event): Promise<AnswerReviewResponse> => {
  const { userId } = await requireUser(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  const body = parseRequest(answerReviewRequestSchema, await readJsonBody(event));
  const result = await useContainer().review.answerReview({
    userId,
    clientReviewId: body.clientReviewId,
    cardId: body.cardId,
    expectedVersion: body.expectedVersion,
    rating: body.rating,
    durationMs: body.durationMs ?? null,
  });
  return toAnswerReviewResponse(result);
});
