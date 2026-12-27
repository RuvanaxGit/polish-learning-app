import { z } from 'zod';
import type { ZodType } from 'zod';
import {
  saveVocabularyResponseSchema,
  translationPreviewResponseSchema,
  vocabularyItemDetailResponseSchema,
  vocabularyItemSchema,
  vocabularyListResponseSchema,
} from '#shared/contracts/vocabulary';
import type {
  ConfirmTranslationRequest,
  ListVocabularyQuery,
  SaveVocabularyRequest,
  SaveVocabularyResponse,
  TranslationPreviewResponse,
  UpdateVocabularyItemRequest,
  VocabularyItemDetailResponse,
  VocabularyItemResponse,
  VocabularyListResponse,
} from '#shared/contracts/vocabulary';

/**
 * Vocabulary endpoints (step 4.6 contracts). Called in the browser only, like
 * the dictionary calls: mutations need an Origin header for the CSRF check.
 * Nothing is retried automatically; the translation preview may cost one
 * lookup. Responses are validated with the shared schemas.
 */
export function useVocabularyApi() {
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

  // Plain string URLs, as in useDictionaryApi: typed-route inference is not needed with schema validation.
  const send = (url: string, method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', body?: Record<string, unknown>) =>
    $fetch<unknown>(url, { method, ...(body === undefined ? {} : { body }) });
  const itemUrl = (id: string) => `/api/vocabulary/${encodeURIComponent(id)}`;

  return {
    list: (query: ListVocabularyQuery): Promise<ApiResult<VocabularyListResponse>> =>
      call(vocabularyListResponseSchema, () => $fetch<unknown>('/api/vocabulary', { query })),
    get: (id: string): Promise<ApiResult<VocabularyItemDetailResponse>> =>
      call(vocabularyItemDetailResponseSchema, () => $fetch<unknown>(itemUrl(id))),
    save: (request: SaveVocabularyRequest): Promise<ApiResult<SaveVocabularyResponse>> =>
      call(saveVocabularyResponseSchema, () => send('/api/vocabulary', 'POST', { ...request })),
    update: (id: string, request: UpdateVocabularyItemRequest): Promise<ApiResult<VocabularyItemResponse>> =>
      call(vocabularyItemSchema, () => send(itemUrl(id), 'PATCH', { ...request })),
    previewTranslation: (id: string): Promise<ApiResult<TranslationPreviewResponse>> =>
      call(translationPreviewResponseSchema, () => send(`${itemUrl(id)}/translation-preview`, 'POST', {})),
    confirmTranslation: (id: string, request: ConfirmTranslationRequest): Promise<ApiResult<VocabularyItemResponse>> =>
      call(vocabularyItemSchema, () => send(`${itemUrl(id)}/translation`, 'PUT', { ...request })),
    // 204 without a body.
    remove: (id: string): Promise<ApiResult<null>> =>
      call(z.unknown().transform(() => null), () => send(itemUrl(id), 'DELETE')),
  };
}
