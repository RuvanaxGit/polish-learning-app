import type { LlmModuleDeps } from '../../server/core/modules/llm/index';

export type LlmStore = NonNullable<LlmModuleDeps['store']>;
type Settlement = Parameters<LlmStore['settleFailure']>[1];
type Reservation = Parameters<LlmStore['reserve']>[0];

export type MemoryUsageRow = {
  id: string;
  userId: string | null;
  model: string;
  feature: string;
  status: string;
  estimatedTokens: number;
  estimatedCostMicroUsd: number;
  chargedTokens: number;
  chargedCostMicroUsd: number;
};

/**
 * In-memory ledger and cache for offline tests (no database). Reservations
 * are always granted unless `refuseBudget` is set; the PostgreSQL store's
 * quota and budget logic is covered by the integration tests.
 */
export function createMemoryLlmStore(options: Readonly<{ refuseBudget?: boolean; failSettlement?: boolean }> = {}) {
  const usage: MemoryUsageRow[] = [];
  const cache: { id: string; key: string; output: unknown; isNegative: boolean }[] = [];

  function row(input: Reservation, status: string, charged: boolean): MemoryUsageRow {
    return {
      id: `u${usage.length}`,
      userId: input.userId,
      model: input.model,
      feature: input.feature,
      status,
      estimatedTokens: input.estimatedTokens,
      estimatedCostMicroUsd: input.estimatedCostMicroUsd,
      chargedTokens: charged ? input.estimatedTokens : 0,
      chargedCostMicroUsd: charged ? input.estimatedCostMicroUsd : 0,
    };
  }

  function settle(usageId: string, settlement: Settlement): boolean {
    const target = usage.find(candidate => candidate.id === usageId);
    if (!target || (target.status !== 'reserved' && target.status !== 'abandoned')) {
      return false;
    }
    Object.assign(target, { status: settlement.status, chargedTokens: settlement.chargedTokens, chargedCostMicroUsd: settlement.chargedCostMicroUsd });
    return true;
  }

  const store: LlmStore = {
    async findActiveCache(key) {
      const hit = cache.find(entry => entry.key === key);
      return hit ? { id: hit.id, output: hit.output, isNegative: hit.isNegative } : null;
    },
    async recordEvent(event) {
      usage.push({ id: `u${usage.length}`, userId: event.userId, model: event.model, feature: event.feature, status: event.status, estimatedTokens: 0, estimatedCostMicroUsd: 0, chargedTokens: 0, chargedCostMicroUsd: 0 });
    },
    async reserve(input) {
      if (options.refuseBudget) {
        usage.push(row(input, 'refused_budget', false));
        return { kind: 'refused_budget' };
      }
      const reserved = row(input, 'reserved', true);
      usage.push(reserved);
      return { kind: 'reserved', usageId: reserved.id };
    },
    async settleSuccess(usageId, settlement, entry) {
      if (options.failSettlement) {
        throw new Error('settlement unavailable');
      }
      let stored = cache.find(candidate => candidate.key === entry.cacheKey);
      if (!stored) {
        stored = { id: `c${cache.length}`, key: entry.cacheKey, output: structuredClone(entry.output), isNegative: entry.isNegative };
        cache.push(stored);
      }
      return { id: stored.id, output: stored.output, isNegative: stored.isNegative, settled: settle(usageId, settlement) };
    },
    async settleFailure(usageId, settlement) {
      return settle(usageId, settlement);
    },
    async cacheEntryExists(id) {
      return cache.some(entry => entry.id === id);
    },
    async readUsage() {
      return { requests: { lookup: 0, details: 0 }, userTokens: 0, dayCostMicroUsd: 0, monthCostMicroUsd: 0 };
    },
  };
  return { store, usage, cache };
}
