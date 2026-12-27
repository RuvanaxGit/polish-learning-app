// Typed domain errors. Use cases throw these; one mapper in server/utils turns
// them into HTTP responses (AGENTS.md "Validation and errors").

export type ErrorIssue = Readonly<{ path: string; message: string }>;

export abstract class DomainError extends Error {
  abstract readonly code: string;
}

export class ValidationError extends DomainError {
  override readonly name = 'ValidationError';
  readonly code = 'validation_failed';

  constructor(message: string, readonly issues: readonly ErrorIssue[] = []) {
    super(message);
  }
}

export class NotFoundError extends DomainError {
  override readonly name = 'NotFoundError';
  readonly code = 'not_found';
}

/**
 * The approved conflict codes (D-54, D-55, D-56, D-60). Each is a `409` whose
 * code tells the client what to refresh or ask; the set is closed so a typo
 * cannot invent a new client-visible code.
 */
export type ConflictCode
  = | 'timezone_unsupported'
    | 'translation_language_changed'
    | 'item_changed'
    | 'proposal_changed'
    | 'overwrite_confirmation_required'
    | 'already_in_language'
    | 'review_id_reused'
    | 'card_changed'
    | 'card_suspended'
    | 'card_not_due'
    | 'new_limit_reached';

/** The request conflicts with the current state (409). The message is sent to the client: keep it generic. */
export class ConflictError extends DomainError {
  override readonly name = 'ConflictError';

  constructor(readonly code: ConflictCode, message: string) {
    super(message);
  }
}

/** Quota buckets a user can exhaust (D-27). The token cap is reported in the bucket of the refused request. */
export type QuotaBucket = 'lookup' | 'details';

/**
 * A user's daily LLM quota is used up (429). `resetsAt` is the start of the
 * next UTC day, computed from the injected Clock; it is sent to the client.
 */
export class QuotaExceededError extends DomainError {
  override readonly name = 'QuotaExceededError';
  readonly code = 'quota_exceeded';

  constructor(readonly bucket: QuotaBucket, readonly resetsAt: Date) {
    super(`Daily ${bucket} quota exceeded`);
  }
}

/**
 * Uncached LLM work is not possible right now (503): the kill switch is off
 * (`disabled`) or the global budget is spent (`budget`). The reason is for
 * logs and the usage ledger only; clients get one generic message.
 */
export class LlmUnavailableError extends DomainError {
  override readonly name = 'LlmUnavailableError';
  readonly code = 'llm_unavailable';

  constructor(readonly reason: 'disabled' | 'budget') {
    super(`LLM unavailable: ${reason}`);
  }
}

/**
 * The provider call failed or returned unusable output (502): timeout,
 * provider error, schema-invalid or incomplete content. Never carries provider
 * messages; `kind` is a short internal label for logs.
 */
export class LlmFailedError extends DomainError {
  override readonly name = 'LlmFailedError';
  readonly code = 'llm_failed';

  constructor(readonly kind: string = 'unknown') {
    super(`LLM request failed: ${kind}`);
  }
}
