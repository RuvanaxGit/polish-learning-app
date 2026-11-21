import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { llmCache, llmUsage } from '../../../db/schema/llm';
import type { CachedEntry, LlmStore, ReservationResult } from '../application/ports';
import { decideReservation, usageWindows } from '../domain/quota';

/**
 * Advisory lock key of the LLM ledger (D-44, plan P-2): one global,
 * transaction-scoped lock serializes every quota and budget reservation.
 * Two-int form: (namespace, key). The namespace spells "LLMR" so it cannot
 * collide with other advisory locks in this database.
 */
export const LLM_LEDGER_LOCK = { namespace: 0x4C4C4D52, key: 1 } as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** Statuses that count as a request against the per-user bucket (ARCHITECTURE 9.2.1). */
const COUNTED_STATUSES = sql`('reserved', 'succeeded', 'failed', 'abandoned')`;

function toNumber(value: unknown): number {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(number)) {
    throw new Error('Unexpected aggregate value in llm_usage');
  }
  return number;
}

export function createDrizzleLlmStore(db: Database): LlmStore {
  return {
    async findActiveCache(key) {
      const [row] = await db
        .select({ id: llmCache.id, output: llmCache.output, isNegative: llmCache.isNegative })
        .from(llmCache)
        .where(and(eq(llmCache.cacheKey, key), isNull(llmCache.invalidatedAt)))
        .limit(1);
      return row ?? null;
    },

    async recordEvent(event) {
      await db.insert(llmUsage).values({
        userId: event.userId,
        feature: event.feature,
        quotaBucket: event.bucket,
        model: event.model,
        promptVersion: event.promptVersion,
        cacheKey: event.cacheKey,
        status: event.status,
        estimatedTokens: 0,
        estimatedCostMicroUsd: 0,
        chargedTokens: 0,
        chargedCostMicroUsd: 0,
        errorCode: event.errorCode,
        createdAt: event.at,
        finishedAt: event.at,
      });
    },

    async reserve(input, limits) {
      const windows = usageWindows(input.at);
      // READ COMMITTED (set explicitly): every statement after the lock sees all
      // reservations committed by earlier lock holders. Under REPEATABLE READ
      // the snapshot would predate the lock and could miss them.
      return db.transaction(async (tx): Promise<ReservationResult> => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(${LLM_LEDGER_LOCK.namespace}::int, ${LLM_LEDGER_LOCK.key}::int)`);

        // One scan bounded by the month window; FILTER clauses give the four sums.
        const result = await tx.execute<Record<string, unknown>>(sql`
          SELECT
            count(*) FILTER (WHERE user_id = ${input.userId} AND quota_bucket = ${input.bucket}
              AND status IN ${COUNTED_STATUSES} AND created_at >= ${windows.dayStart} AND created_at < ${windows.dayEnd}) AS bucket_requests,
            coalesce(sum(charged_tokens) FILTER (WHERE user_id = ${input.userId}
              AND created_at >= ${windows.dayStart} AND created_at < ${windows.dayEnd}), 0) AS user_tokens,
            coalesce(sum(charged_cost_micro_usd) FILTER (WHERE created_at >= ${windows.dayStart} AND created_at < ${windows.dayEnd}), 0) AS day_cost,
            coalesce(sum(charged_cost_micro_usd), 0) AS month_cost
          FROM llm_usage
          WHERE created_at >= ${windows.monthStart} AND created_at < ${windows.monthEnd}`);
        const row = result.rows[0] ?? {};
        const decision = decideReservation(
          { userId: input.userId, bucket: input.bucket, estimatedTokens: input.estimatedTokens, estimatedCostMicroUsd: input.estimatedCostMicroUsd },
          {
            bucketRequests: toNumber(row.bucket_requests ?? 0),
            userTokens: toNumber(row.user_tokens ?? 0),
            dayCostMicroUsd: toNumber(row.day_cost ?? 0),
            monthCostMicroUsd: toNumber(row.month_cost ?? 0),
          },
          limits,
          windows,
        );

        const base = {
          userId: input.userId,
          feature: input.feature,
          quotaBucket: input.bucket,
          model: input.model,
          promptVersion: input.promptVersion,
          cacheKey: input.cacheKey,
          estimatedTokens: input.estimatedTokens,
          estimatedCostMicroUsd: input.estimatedCostMicroUsd,
          createdAt: input.at,
        };
        if (decision.kind === 'reserve') {
          const [reserved] = await tx.insert(llmUsage)
            .values({ ...base, status: 'reserved', chargedTokens: input.estimatedTokens, chargedCostMicroUsd: input.estimatedCostMicroUsd, finishedAt: null })
            .returning({ id: llmUsage.id });
          if (!reserved) {
            throw new Error('reservation insert returned no row');
          }
          return { kind: 'reserved', usageId: reserved.id };
        }
        const status = decision.kind === 'refuse_quota' ? 'refused_quota' : 'refused_budget';
        await tx.insert(llmUsage).values({ ...base, status, chargedTokens: 0, chargedCostMicroUsd: 0, finishedAt: input.at });
        return decision.kind === 'refuse_quota' ? { kind: 'refused_quota', resetsAt: decision.resetsAt } : { kind: 'refused_budget' };
      }, { isolationLevel: 'read committed' });
    },

    async settleSuccess(usageId, settlement, entry) {
      return db.transaction(async (tx) => {
        // Another process may have stored the same key first; keep its row (one active row per key).
        await tx.insert(llmCache).values({
          cacheKey: entry.cacheKey,
          feature: entry.feature,
          promptVersion: entry.promptVersion,
          model: entry.model,
          targetLanguage: entry.targetLanguage,
          input: entry.input,
          output: entry.output,
          isNegative: entry.isNegative,
        }).onConflictDoNothing({ target: llmCache.cacheKey, where: sql`invalidated_at IS NULL` });

        const [stored] = await tx
          .select({ id: llmCache.id, output: llmCache.output, isNegative: llmCache.isNegative })
          .from(llmCache)
          .where(and(eq(llmCache.cacheKey, entry.cacheKey), isNull(llmCache.invalidatedAt)))
          .limit(1);
        if (!stored) {
          throw new Error('active cache row missing after insert');
        }

        const settled = await settle(tx, usageId, settlement);
        return { ...(stored as CachedEntry), settled };
      }, { isolationLevel: 'read committed' });
    },

    async settleFailure(usageId, settlement) {
      return settle(db, usageId, settlement);
    },

    async cacheEntryExists(id, feature) {
      // Ids come from clients (report targets): anything but a uuid cannot exist.
      if (!UUID.test(id)) {
        return false;
      }
      const [row] = await db.select({ id: llmCache.id }).from(llmCache)
        .where(and(eq(llmCache.id, id), eq(llmCache.feature, feature), isNull(llmCache.invalidatedAt)))
        .limit(1);
      return row !== undefined;
    },

    async readUsage(userId, windows) {
      // The predicates mirror the reservation query above (same statuses,
      // windows, and charged columns). No lock: a summary may be a moment
      // stale; only `reserve` decides.
      const result = await db.execute<Record<string, unknown>>(sql`
        SELECT
          count(*) FILTER (WHERE user_id = ${userId} AND quota_bucket = 'lookup'
            AND status IN ${COUNTED_STATUSES} AND created_at >= ${windows.dayStart} AND created_at < ${windows.dayEnd}) AS lookup_requests,
          count(*) FILTER (WHERE user_id = ${userId} AND quota_bucket = 'details'
            AND status IN ${COUNTED_STATUSES} AND created_at >= ${windows.dayStart} AND created_at < ${windows.dayEnd}) AS details_requests,
          coalesce(sum(charged_tokens) FILTER (WHERE user_id = ${userId}
            AND created_at >= ${windows.dayStart} AND created_at < ${windows.dayEnd}), 0) AS user_tokens,
          coalesce(sum(charged_cost_micro_usd) FILTER (WHERE created_at >= ${windows.dayStart} AND created_at < ${windows.dayEnd}), 0) AS day_cost,
          coalesce(sum(charged_cost_micro_usd), 0) AS month_cost
        FROM llm_usage
        WHERE created_at >= ${windows.monthStart} AND created_at < ${windows.monthEnd}`);
      const row = result.rows[0] ?? {};
      return {
        requests: { lookup: toNumber(row.lookup_requests ?? 0), details: toNumber(row.details_requests ?? 0) },
        userTokens: toNumber(row.user_tokens ?? 0),
        dayCostMicroUsd: toNumber(row.day_cost ?? 0),
        monthCostMicroUsd: toNumber(row.month_cost ?? 0),
      };
    },
  };
}

type Executor = Pick<Database, 'update'>;

/**
 * Idempotent settlement: only a `reserved` (or operator-`abandoned`) row is
 * updated, so a second settlement of the same row changes nothing and can
 * never charge twice.
 */
async function settle(executor: Executor, usageId: string, settlement: Parameters<LlmStore['settleFailure']>[1]): Promise<boolean> {
  const updated = await executor.update(llmUsage)
    .set({
      status: settlement.status,
      chargedTokens: settlement.chargedTokens,
      chargedCostMicroUsd: settlement.chargedCostMicroUsd,
      inputTokens: settlement.inputTokens,
      cachedInputTokens: settlement.cachedInputTokens,
      outputTokens: settlement.outputTokens,
      latencyMs: settlement.latencyMs,
      errorCode: settlement.errorCode,
      finishedAt: settlement.at,
    })
    .where(and(eq(llmUsage.id, usageId), inArray(llmUsage.status, ['reserved', 'abandoned'])))
    .returning({ id: llmUsage.id });
  return updated.length > 0;
}
