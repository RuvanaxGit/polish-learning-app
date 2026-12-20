import type { QuotaBucket } from './prompt';

/** D-27 limits; parsed from config (defaults unchanged). Amounts are integer micro-USD. */
export type LlmLimits = Readonly<{
  requestsPerDay: Readonly<Record<QuotaBucket, number>>;
  tokensPerDay: number;
  dailyBudgetMicroUsd: number;
  monthlyBudgetMicroUsd: number;
}>;

/** UTC accounting windows (ARCHITECTURE 9.2.1): [start, end). */
export type UsageWindows = Readonly<{ dayStart: Date; dayEnd: Date; monthStart: Date; monthEnd: Date }>;

export function usageWindows(now: Date): UsageWindows {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();
  return {
    dayStart: new Date(Date.UTC(year, month, day)),
    dayEnd: new Date(Date.UTC(year, month, day + 1)),
    monthStart: new Date(Date.UTC(year, month, 1)),
    monthEnd: new Date(Date.UTC(year, month + 1, 1)),
  };
}

/** Sums over the windows, read under the reservation lock. */
export type UsageSnapshot = Readonly<{
  /** The user's counted requests in the bucket today (reserved, succeeded, failed, abandoned). */
  bucketRequests: number;
  /** The user's charged tokens today, all buckets. */
  userTokens: number;
  /** Global charged cost today and this month. */
  dayCostMicroUsd: number;
  monthCostMicroUsd: number;
}>;

export type ReservationAsk = Readonly<{
  /** Null for system jobs: they count toward global budgets only. */
  userId: string | null;
  bucket: QuotaBucket;
  estimatedTokens: number;
  estimatedCostMicroUsd: number;
}>;

export type ReservationDecision
  = | Readonly<{ kind: 'reserve' }>
    | Readonly<{ kind: 'refuse_quota'; resetsAt: Date }>
    | Readonly<{ kind: 'refuse_budget' }>;

/**
 * The reservation decision (plan 7.1 step 4), in this order: the user's
 * request count, the user's tokens, the global daily budget, the global
 * monthly budget. In-flight requests already count at their estimate, so a
 * limit is only exceeded when an actual cost is above its estimate.
 */
export function decideReservation(ask: ReservationAsk, usage: UsageSnapshot, limits: LlmLimits, windows: UsageWindows): ReservationDecision {
  if (ask.userId !== null) {
    if (usage.bucketRequests >= limits.requestsPerDay[ask.bucket]) {
      return { kind: 'refuse_quota', resetsAt: windows.dayEnd };
    }
    if (usage.userTokens + ask.estimatedTokens > limits.tokensPerDay) {
      return { kind: 'refuse_quota', resetsAt: windows.dayEnd };
    }
  }
  if (usage.dayCostMicroUsd + ask.estimatedCostMicroUsd > limits.dailyBudgetMicroUsd) {
    return { kind: 'refuse_budget' };
  }
  if (usage.monthCostMicroUsd + ask.estimatedCostMicroUsd > limits.monthlyBudgetMicroUsd) {
    return { kind: 'refuse_budget' };
  }
  return { kind: 'reserve' };
}
