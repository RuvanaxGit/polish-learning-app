import type { ApiError } from '../../shared/contracts/errors';
import { ConflictError, DomainError, LlmFailedError, LlmUnavailableError, NotFoundError, QuotaExceededError, ValidationError } from '../core/shared/errors';

/** An HTTP-level failure raised by the Nitro layer itself (auth, body parsing). */
export class HttpFailure extends Error {
  override readonly name = 'HttpFailure';

  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export type ApiErrorResponse = Readonly<{ status: number; body: ApiError }>;

/**
 * The single mapping from errors to HTTP responses (AGENTS.md "Validation and
 * errors"). Unknown errors become a generic 500: no stack traces, no provider
 * or database messages reach the client.
 */
export function toApiErrorResponse(error: unknown): ApiErrorResponse {
  if (error instanceof HttpFailure) {
    return { status: error.status, body: { error: { code: error.code, message: error.message } } };
  }
  if (error instanceof ValidationError) {
    return { status: 400, body: { error: { code: error.code, message: error.message, issues: [...error.issues] } } };
  }
  if (error instanceof NotFoundError) {
    return { status: 404, body: { error: { code: error.code, message: 'Not found' } } };
  }
  if (error instanceof ConflictError) {
    return { status: 409, body: { error: { code: error.code, message: error.message } } };
  }
  // LLM errors use fixed client messages: internal reasons (kill switch vs.
  // budget, provider failure kind) never reach the client.
  if (error instanceof QuotaExceededError) {
    const resetsAt = Number.isNaN(error.resetsAt.getTime()) ? undefined : error.resetsAt.toISOString();
    return { status: 429, body: { error: { code: error.code, message: 'Daily limit reached', ...(resetsAt ? { resetsAt } : {}) } } };
  }
  if (error instanceof LlmUnavailableError) {
    return { status: 503, body: { error: { code: error.code, message: 'AI features are temporarily unavailable' } } };
  }
  if (error instanceof LlmFailedError) {
    return { status: 502, body: { error: { code: error.code, message: 'The AI request failed. Please try again.' } } };
  }
  if (error instanceof DomainError) {
    return { status: 400, body: { error: { code: error.code, message: error.message } } };
  }
  return { status: 500, body: { error: { code: 'internal_error', message: 'Something went wrong' } } };
}
