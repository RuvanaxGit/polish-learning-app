import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { user } from './auth';

// Owned by the llm module (ARCHITECTURE.md sections 4, 7.6, 9.2.1; Phase 3
// plan revision 2, section 5.1). Written only by the gateway (step 3.5).

const LLM_FEATURES = sql`('lookup', 'short_translation', 'details')`;

/**
 * Shared LLM results (no user_id: cached content is not personal).
 * Lifecycle: an operator invalidates a row by setting `invalidated_at`; the
 * row is kept (history), and the partial unique index lets the gateway insert
 * a fresh active row with the same key. At most one active row per key.
 */
export const llmCache = pgTable('llm_cache', {
  id: uuid().primaryKey().default(sql`uuidv7()`),
  // sha256 hex of feature | prompt version | model | target language | canonical JSON input (ARCHITECTURE 7.6).
  cacheKey: text().notNull(),
  feature: text().notNull(),
  promptVersion: text().notNull(),
  model: text().notNull(),
  targetLanguage: text(),
  // Normalized request without user data, and the refined (validated) output.
  input: jsonb().notNull(),
  output: jsonb().notNull(),
  // A valid "no result" (not Polish, refusal), cached like any other output.
  isNegative: boolean().notNull().default(false),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  invalidatedAt: timestamp({ withTimezone: true }),
}, table => [
  uniqueIndex('llm_cache_active_key_unique').on(table.cacheKey).where(sql`invalidated_at IS NULL`),
  check('llm_cache_key_sha256', sql`${table.cacheKey} ~ '^[0-9a-f]{64}$'`),
  check('llm_cache_feature', sql`${table.feature} IN ${LLM_FEATURES}`),
  check('llm_cache_target_language', sql`${table.targetLanguage} IS NULL OR ${table.targetLanguage} IN ('ru', 'en', 'uk')`),
  check('llm_cache_prompt_version', sql`length(${table.promptVersion}) BETWEEN 1 AND 100`),
  check('llm_cache_model', sql`length(${table.model}) BETWEEN 1 AND 100`),
  check('llm_cache_invalidated_after_created', sql`${table.invalidatedAt} IS NULL OR ${table.invalidatedAt} >= ${table.createdAt}`),
]);

/**
 * The only LLM ledger (ARCHITECTURE 9.2.1, plan P-3). One row per request
 * attempt. `charged_*` is what counts toward quotas and budgets: it starts at
 * the worst-case estimate when a row is reserved and is overwritten at
 * settlement; `estimated_*` never changes. The CHECKs below encode the
 * accounting table of ARCHITECTURE 9.2.1 so no write path can break it.
 */
export const llmUsage = pgTable('llm_usage', {
  id: uuid().primaryKey().default(sql`uuidv7()`),
  // Null for system jobs; set to null when a user is deleted, so budget history survives.
  userId: uuid().references(() => user.id, { onDelete: 'set null' }),
  feature: text().notNull(),
  quotaBucket: text().notNull(),
  model: text().notNull(),
  promptVersion: text().notNull(),
  // Not a foreign key: refused or failed attempts have no cache row.
  cacheKey: text(),
  status: text().notNull(),
  estimatedTokens: integer().notNull(),
  estimatedCostMicroUsd: bigint({ mode: 'number' }).notNull(),
  chargedTokens: integer().notNull(),
  chargedCostMicroUsd: bigint({ mode: 'number' }).notNull(),
  // Provider-reported usage; 0 when unknown. Output includes reasoning tokens.
  inputTokens: integer().notNull().default(0),
  cachedInputTokens: integer().notNull().default(0),
  outputTokens: integer().notNull().default(0),
  latencyMs: integer(),
  errorCode: text(),
  // Accounting time. Written from the injected Clock (no database default), so
  // UTC-window tests are deterministic.
  createdAt: timestamp({ withTimezone: true }).notNull(),
  finishedAt: timestamp({ withTimezone: true }),
}, table => [
  index('llm_usage_user_created_idx').on(table.userId, table.createdAt),
  index('llm_usage_created_idx').on(table.createdAt),
  // Stale-reservation sweep (operator SQL) and in-flight estimates.
  index('llm_usage_reserved_created_idx').on(table.createdAt).where(sql`status = 'reserved'`),
  check('llm_usage_feature', sql`${table.feature} IN ${LLM_FEATURES}`),
  check('llm_usage_quota_bucket', sql`${table.quotaBucket} IN ('lookup', 'details')`),
  check('llm_usage_status', sql`${table.status} IN ('reserved', 'succeeded', 'failed', 'cache_hit', 'deduplicated', 'refused_quota', 'refused_budget', 'refused_disabled', 'abandoned')`),
  check('llm_usage_model', sql`length(${table.model}) BETWEEN 1 AND 100`),
  check('llm_usage_prompt_version', sql`length(${table.promptVersion}) BETWEEN 1 AND 100`),
  check('llm_usage_cache_key_sha256', sql`${table.cacheKey} IS NULL OR ${table.cacheKey} ~ '^[0-9a-f]{64}$'`),
  check('llm_usage_non_negative', sql`${table.estimatedTokens} >= 0 AND ${table.estimatedCostMicroUsd} >= 0 AND ${table.chargedTokens} >= 0 AND ${table.chargedCostMicroUsd} >= 0 AND ${table.inputTokens} >= 0 AND ${table.cachedInputTokens} >= 0 AND ${table.outputTokens} >= 0 AND (${table.latencyMs} IS NULL OR ${table.latencyMs} >= 0)`),
  check('llm_usage_cached_within_input', sql`${table.cachedInputTokens} <= ${table.inputTokens}`),
  // In flight and swept rows count at the estimate (9.2.1 table, P-3).
  check('llm_usage_unsettled_charged_estimate', sql`${table.status} NOT IN ('reserved', 'abandoned') OR (${table.chargedTokens} = ${table.estimatedTokens} AND ${table.chargedCostMicroUsd} = ${table.estimatedCostMicroUsd})`),
  // Rows that never reached the provider count nothing (9.2.1 table).
  check('llm_usage_uncounted_zero', sql`${table.status} NOT IN ('cache_hit', 'deduplicated', 'refused_quota', 'refused_budget', 'refused_disabled') OR (${table.chargedTokens} = 0 AND ${table.chargedCostMicroUsd} = 0)`),
  // Only an in-flight reservation is unfinished.
  check('llm_usage_finished', sql`(${table.status} = 'reserved') = (${table.finishedAt} IS NULL)`),
  check('llm_usage_finished_after_created', sql`${table.finishedAt} IS NULL OR ${table.finishedAt} >= ${table.createdAt}`),
  check('llm_usage_error_code', sql`${table.errorCode} IS NULL OR length(${table.errorCode}) BETWEEN 1 AND 100`),
]);
