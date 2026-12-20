import { z } from 'zod';

// GET /api/llm/usage (Phase 3 step 3.7, plan P-6): the caller's own AI usage
// in the current UTC quota day. Global budget amounts are never exposed.

const count = z.int().min(0);

/**
 * `available` is optimistic: it is false only when a new uncached request in
 * the bucket would certainly be refused right now (count or token limit
 * reached, global budget spent, or AI disabled). The next request's token
 * estimate is unknown here, so `true` means a request with the smallest
 * possible estimate would be accepted; a larger one can still get 429/503.
 * Cached results are served either way and never count.
 */
export const bucketUsageSchema = z.object({
  /** Uncached requests counted today (reserved, succeeded, failed, abandoned). */
  used: count,
  limit: count,
  available: z.boolean(),
}).strict();

export const llmUsageResponseSchema = z.object({
  /** The UTC quota day, `YYYY-MM-DD`. */
  day: z.iso.date(),
  /** Start of the next UTC quota day (ISO 8601). */
  resetsAt: z.iso.datetime(),
  /** True when at least one bucket is available. */
  available: z.boolean(),
  /** Lookups and short translations (one bucket, D-27). */
  lookups: bucketUsageSchema,
  details: bucketUsageSchema,
  /** Tokens charged today across both buckets; can exceed the limit when actual usage beats the estimate. */
  tokens: z.object({ used: count, limit: count }).strict(),
}).strict();

export type BucketUsage = z.infer<typeof bucketUsageSchema>;
export type LlmUsageResponse = z.infer<typeof llmUsageResponseSchema>;
