import type { ZodType } from 'zod';
import type { LlmFeature, QuotaBucket } from '../domain/prompt';
import type { LlmLimits, UsageWindows } from '../domain/quota';
import type { UserUsageSnapshot } from '../domain/usage-summary';

/**
 * Provider-reported usage. Cache reads and writes are subsets of
 * `inputTokens`; `outputTokens` includes `reasoningTokens`.
 */
export type ProviderUsage = Readonly<{
  inputTokens: number;
  cachedInputTokens: number;
  cacheWrite30mTokens: number;
  cacheWrite12hTokens: number;
  outputTokens: number;
  reasoningTokens: number;
}>;

export type ProviderRequest<T> = Readonly<{
  model: string;
  instructions: string;
  /** Delimited JSON data built by the prompt; never concatenated into instructions. */
  input: string;
  schema: ZodType<T>;
  schemaName: string;
  maxOutputTokens: number;
  timeoutMs: number;
}>;

/**
 * Normalized failure kinds. Raw provider messages are never passed on
 * (AGENTS.md "Validation and errors").
 * - `network`: the request may or may not have reached the provider.
 * - `incomplete`: e.g. `max_output_tokens` reached (often by reasoning); billed.
 * - `invalid_output`: no parseable output matching the schema; billed.
 */
export type ProviderErrorKind
  = | 'timeout'
    | 'rate_limited'
    | 'insufficient_quota'
    | 'auth'
    | 'bad_request'
    | 'server'
    | 'network'
    | 'incomplete'
    | 'invalid_output'
    | 'unknown';

/** `usage: null` means the provider reported none; callers charge their estimate and treat accounting as uncertain. */
export type ProviderResult<T>
  = | Readonly<{ kind: 'ok'; output: T; usage: ProviderUsage | null; latencyMs: number }>
    | Readonly<{ kind: 'refusal'; usage: ProviderUsage | null; latencyMs: number }>
    | Readonly<{ kind: 'error'; error: ProviderErrorKind; usage: ProviderUsage | null; latencyMs: number; httpStatus: number | null }>;

export interface LlmProvider {
  readonly id: string;
  /** Never throws for provider failures and never retries; returns a typed result. */
  complete<T>(request: ProviderRequest<T>): Promise<ProviderResult<T>>;
}

// ---------------------------------------------------------------------------
// Persistence port of the gateway (implemented by infrastructure/drizzle-llm-store.ts).

export type LlmUsageStatus
  = | 'reserved' | 'succeeded' | 'failed' | 'cache_hit' | 'deduplicated'
    | 'refused_quota' | 'refused_budget' | 'refused_disabled' | 'abandoned';

/** Identifies one gateway request in the ledger. */
export type UsageContext = Readonly<{
  userId: string | null;
  feature: LlmFeature;
  bucket: QuotaBucket;
  model: string;
  promptVersion: string;
  cacheKey: string;
}>;

/** A ledger row that never reaches the provider: charged 0, finished at once. */
export type UsageEvent = UsageContext & Readonly<{
  status: 'cache_hit' | 'deduplicated' | 'refused_disabled' | 'refused_quota' | 'refused_budget';
  errorCode: string | null;
  at: Date;
}>;

export type ReservationInput = UsageContext & Readonly<{
  estimatedTokens: number;
  estimatedCostMicroUsd: number;
  /** Accounting time, from the Clock. */
  at: Date;
}>;

export type ReservationResult
  = | Readonly<{ kind: 'reserved'; usageId: string }>
    | Readonly<{ kind: 'refused_quota'; resetsAt: Date }>
    | Readonly<{ kind: 'refused_budget' }>;

export type Settlement = Readonly<{
  status: 'succeeded' | 'failed';
  chargedTokens: number;
  chargedCostMicroUsd: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  latencyMs: number | null;
  errorCode: string | null;
  at: Date;
}>;

export type NewCacheEntry = Readonly<{
  cacheKey: string;
  feature: LlmFeature;
  promptVersion: string;
  model: string;
  targetLanguage: string | null;
  input: unknown;
  output: unknown;
  isNegative: boolean;
}>;

/** An active llm_cache row; `output` is raw JSON and is validated by the caller. */
export type CachedEntry = Readonly<{ id: string; output: unknown; isNegative: boolean }>;

export interface LlmStore {
  findActiveCache(cacheKey: string): Promise<CachedEntry | null>;
  recordEvent(event: UsageEvent): Promise<void>;
  /**
   * Atomically checks every applicable limit and inserts one row: `reserved`
   * (charged = estimate) or `refused_quota` / `refused_budget` (charged 0).
   */
  reserve(input: ReservationInput, limits: LlmLimits): Promise<ReservationResult>;
  /**
   * One transaction: stores the output (or keeps the existing active row for
   * the key) and settles the reservation. Returns the stored row. Settling an
   * already settled row changes nothing (`settled: false`).
   */
  settleSuccess(usageId: string, settlement: Settlement, entry: NewCacheEntry): Promise<CachedEntry & Readonly<{ settled: boolean }>>;
  /** Settles a reservation as failed; idempotent (returns false if it was already settled). */
  settleFailure(usageId: string, settlement: Settlement): Promise<boolean>;
  /** Whether an active (not invalidated) cache row with this id exists for the feature. */
  cacheEntryExists(id: string, feature: LlmFeature): Promise<boolean>;
  /**
   * Read only, no lock: the user's sums in the windows, with the same counting
   * rules as `reserve` (usage summary; the reservation stays authoritative).
   */
  readUsage(userId: string, windows: UsageWindows): Promise<UserUsageSnapshot>;
}
