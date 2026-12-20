import { detailsResponseSchema, lookupResponseSchema, reportResponseSchema } from '#shared/contracts/dictionary-api';
import type { DetailsResponse, LookupResponse, ReportRequest } from '#shared/contracts/dictionary-api';
import { llmUsageResponseSchema } from '#shared/contracts/llm-usage';
import type { LlmUsageResponse } from '#shared/contracts/llm-usage';
import type { ZodType } from 'zod';

/**
 * Dictionary and usage endpoints (step 3.7 contracts). Lookup and details are
 * POSTs that may make a paid LLM call: callers run them in the browser only
 * (an SSR request has no Origin and would fail the CSRF check) and never retry
 * them automatically. Responses are validated with the shared schemas.
 */
export function useDictionaryApi() {
  const { clear } = useCurrentUser();

  async function call<T>(schema: ZodType<T>, request: () => Promise<unknown>): Promise<ApiResult<T>> {
    let raw: unknown;
    try {
      raw = await request();
    }
    catch (error) {
      const failure = toApiFailure(error);
      if (failure.status === 401) {
        // The session ended (signed out elsewhere or expired): back to sign-in.
        clear();
        await navigateTo('/login', { replace: true });
      }
      return { ok: false, failure };
    }
    const parsed = schema.safeParse(raw);
    return parsed.success ? { ok: true, data: parsed.data } : { ok: false, failure: { status: null, error: null } };
  }

  // Plain string URLs: the responses are validated by the shared schemas, and
  // Nitro's typed-route inference on literal URLs exceeds the compiler's depth here.
  const post = (url: string, body: Record<string, unknown>) => $fetch<unknown>(url, { method: 'POST', body });
  const get = (url: string) => $fetch<unknown>(url);

  return {
    lookup: (q: string): Promise<ApiResult<LookupResponse>> =>
      call(lookupResponseSchema, () => post('/api/dictionary/lookup', { q })),
    details: (lexemeId: string): Promise<ApiResult<DetailsResponse>> =>
      call(detailsResponseSchema, () => post('/api/dictionary/details', { lexemeId })),
    report: (report: ReportRequest): Promise<ApiResult<{ id: string }>> =>
      call(reportResponseSchema, () => post('/api/dictionary/reports', { ...report })),
    usage: (): Promise<ApiResult<LlmUsageResponse>> =>
      call(llmUsageResponseSchema, () => get('/api/llm/usage')),
  };
}
