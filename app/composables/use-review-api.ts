import { answerReviewResponseSchema, reviewQueueResponseSchema } from '#shared/contracts/review';
import type { AnswerReviewRequest, AnswerReviewResponse, ReviewQueueResponse } from '#shared/contracts/review';
import type { ZodType } from 'zod';

/**
 * Review endpoints (step 4.6 contracts). Called in the browser only: answers
 * need an Origin header for the CSRF check. Nothing is retried automatically;
 * the review page resends the same submission when the learner asks (D-55).
 */
export function useReviewApi() {
  const { clear } = useCurrentUser();

  async function call<T>(schema: ZodType<T>, request: () => Promise<unknown>): Promise<ApiResult<T>> {
    let raw: unknown;
    try {
      raw = await request();
    }
    catch (error) {
      const failure = toApiFailure(error);
      if (failure.status === 401) {
        clear();
        await navigateTo('/login', { replace: true });
      }
      return { ok: false, failure };
    }
    const parsed = schema.safeParse(raw);
    return parsed.success ? { ok: true, data: parsed.data } : { ok: false, failure: { status: null, error: null } };
  }

  return {
    /** `limit: 0` returns the counts only, for the dashboard (D-62). */
    queue: (limit?: number): Promise<ApiResult<ReviewQueueResponse>> =>
      call(reviewQueueResponseSchema, () => $fetch<unknown>('/api/review/queue', { query: limit === undefined ? undefined : { limit } })),
    answer: (request: AnswerReviewRequest): Promise<ApiResult<AnswerReviewResponse>> =>
      call(answerReviewResponseSchema, () => $fetch<unknown>('/api/review/answers', { method: 'POST', body: { ...request } })),
  };
}
