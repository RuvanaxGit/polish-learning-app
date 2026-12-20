import type { ZodType } from 'zod';
import { ValidationError } from '../core/shared/errors';

/**
 * Parses request input with a shared contract schema (AGENTS.md: handler →
 * Zod parse → use case). Failures become ValidationError → 400
 * `validation_failed` with issue paths, the same shape use cases produce.
 */
export function parseRequest<T>(schema: ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new ValidationError('Invalid request', parsed.error.issues.map(issue => ({ path: issue.path.join('.'), message: issue.message })));
  }
  return parsed.data;
}
