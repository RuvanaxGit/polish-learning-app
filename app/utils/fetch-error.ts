import { apiErrorSchema } from '#shared/contracts/errors';
import type { ApiError } from '#shared/contracts/errors';

/** Narrows errors thrown by $fetch without importing ofetch (a transitive dependency). */
export function fetchErrorDetails(error: unknown): { statusCode: number | undefined; data: unknown } | null {
  if (typeof error !== 'object' || error === null || !('statusCode' in error)) {
    return null;
  }
  const statusCode = typeof error.statusCode === 'number' ? error.statusCode : undefined;
  const data = 'data' in error ? error.data : undefined;
  return { statusCode, data };
}

/** A failed API call: the HTTP status (null for network errors) and our error body, if it parsed. */
export type ApiFailure = Readonly<{ status: number | null; error: ApiError['error'] | null }>;

export type ApiResult<T> = Readonly<{ ok: true; data: T }> | Readonly<{ ok: false; failure: ApiFailure }>;

export function toApiFailure(error: unknown): ApiFailure {
  const details = fetchErrorDetails(error);
  if (!details) {
    return { status: null, error: null };
  }
  const parsed = apiErrorSchema.safeParse(details.data);
  return { status: details.statusCode ?? null, error: parsed.success ? parsed.data.error : null };
}

/** The error code of a `409` answer (D-63), or null for any other failure. */
export function conflictCode(failure: ApiFailure): string | null {
  return failure.status === 409 ? failure.error?.code ?? null : null;
}
