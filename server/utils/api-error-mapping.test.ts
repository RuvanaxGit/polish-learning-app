import { describe, expect, it } from 'vitest';
import { apiErrorSchema } from '../../shared/contracts/errors';
import { ConflictError, DomainError, LlmFailedError, LlmUnavailableError, NotFoundError, QuotaExceededError, ValidationError } from '../core/shared/errors';
import { HttpFailure, toApiErrorResponse } from './api-error-mapping';

describe('toApiErrorResponse', () => {
  it('maps HTTP failures as given', () => {
    expect(toApiErrorResponse(new HttpFailure(401, 'unauthenticated', 'Authentication required'))).toEqual({
      status: 401,
      body: { error: { code: 'unauthenticated', message: 'Authentication required' } },
    });
  });

  it('maps validation errors to 400 with issues', () => {
    const error = new ValidationError('Invalid settings', [{ path: 'dailyNewLimit', message: 'Too big' }]);
    expect(toApiErrorResponse(error)).toEqual({
      status: 400,
      body: { error: { code: 'validation_failed', message: 'Invalid settings', issues: [{ path: 'dailyNewLimit', message: 'Too big' }] } },
    });
  });

  it('maps not-found errors to 404 without the internal message', () => {
    expect(toApiErrorResponse(new NotFoundError('vocabulary item 123 of user 456'))).toEqual({
      status: 404,
      body: { error: { code: 'not_found', message: 'Not found' } },
    });
  });

  it('hides everything about unexpected errors', () => {
    const response = toApiErrorResponse(new Error('connect ECONNREFUSED 10.0.0.5:5432 user=slowko'));
    expect(response).toEqual({ status: 500, body: { error: { code: 'internal_error', message: 'Something went wrong' } } });
    expect(toApiErrorResponse('a string').status).toBe(500);
  });

  it('maps an exhausted quota to 429 with the reset instant', () => {
    const response = toApiErrorResponse(new QuotaExceededError('details', new Date('2026-11-21T00:00:00Z')));
    expect(response).toEqual({
      status: 429,
      body: { error: { code: 'quota_exceeded', message: 'Daily limit reached', resetsAt: '2026-11-21T00:00:00.000Z' } },
    });
    expect(response.body.error.message).not.toContain('details');
  });

  it('omits resetsAt when the reset instant is not known', () => {
    const response = toApiErrorResponse(new QuotaExceededError('lookup', new Date(Number.NaN)));
    expect(response.status).toBe(429);
    expect(response.body.error).toEqual({ code: 'quota_exceeded', message: 'Daily limit reached' });
    expect('resetsAt' in response.body.error).toBe(false);
  });

  it('maps LLM unavailability to 503 without revealing kill switch vs. budget', () => {
    const disabled = toApiErrorResponse(new LlmUnavailableError('disabled'));
    const budget = toApiErrorResponse(new LlmUnavailableError('budget'));
    expect(disabled).toEqual({ status: 503, body: { error: { code: 'llm_unavailable', message: 'AI features are temporarily unavailable' } } });
    expect(budget).toEqual(disabled);
  });

  it('maps LLM failures to 502 without the internal failure kind', () => {
    const response = toApiErrorResponse(new LlmFailedError('timeout: provider said 504 upstream'));
    expect(response).toEqual({ status: 502, body: { error: { code: 'llm_failed', message: 'The AI request failed. Please try again.' } } });
    expect(JSON.stringify(response)).not.toContain('upstream');
  });

  it('maps conflicts to 409 with their code', () => {
    expect(toApiErrorResponse(new ConflictError('timezone_unsupported', 'Choose a supported time zone in Settings'))).toEqual({
      status: 409,
      body: { error: { code: 'timezone_unsupported', message: 'Choose a supported time zone in Settings' } },
    });
    expect(toApiErrorResponse(new ConflictError('card_changed', 'This card changed. Refresh to continue.')).status).toBe(409);
  });

  it('keeps the generic 400 mapping for other domain errors', () => {
    class ConflictLikeError extends DomainError {
      override readonly name = 'ConflictLikeError';
      readonly code = 'conflict_like';
    }
    expect(toApiErrorResponse(new ConflictLikeError('nope'))).toEqual({ status: 400, body: { error: { code: 'conflict_like', message: 'nope' } } });
  });

  it('produces bodies that satisfy the shared contract; resetsAt is optional and must be ISO 8601', () => {
    const errors = [
      new HttpFailure(401, 'unauthenticated', 'Authentication required'),
      new ValidationError('Invalid', [{ path: 'x', message: 'y' }]),
      new NotFoundError('x'),
      new ConflictError('card_changed', 'Changed'),
      new QuotaExceededError('lookup', new Date('2026-11-21T00:00:00Z')),
      new LlmUnavailableError('budget'),
      new LlmFailedError(),
      new Error('boom'),
    ];
    for (const error of errors) {
      expect(apiErrorSchema.safeParse(toApiErrorResponse(error).body).success).toBe(true);
    }
    // Backward compatible: bodies without resetsAt (all existing responses) still parse.
    expect(apiErrorSchema.safeParse({ error: { code: 'not_found', message: 'Not found' } }).success).toBe(true);
    expect(apiErrorSchema.safeParse({ error: { code: 'quota_exceeded', message: 'x', resetsAt: 'tomorrow' } }).success).toBe(false);
  });
});
