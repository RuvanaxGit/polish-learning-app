import type { QuotaBucket } from './prompt';
import { decideReservation } from './quota';
import type { LlmLimits, UsageWindows } from './quota';

/** The caller's sums in the current windows (same counting rules as a reservation, ARCHITECTURE 9.2.1). */
export type UserUsageSnapshot = Readonly<{
  /** The user's counted requests today per bucket (reserved, succeeded, failed, abandoned). */
  requests: Readonly<Record<QuotaBucket, number>>;
  /** The user's charged tokens today, all buckets. */
  userTokens: number;
  /** Global charged cost today and this month: used only to decide availability, never returned. */
  dayCostMicroUsd: number;
  monthCostMicroUsd: number;
}>;

export type BucketUsageSummary = Readonly<{ used: number; limit: number; available: boolean }>;

export type UsageSummary = Readonly<{
  /** Start of the UTC quota day. */
  dayStart: Date;
  /** Start of the next UTC quota day. */
  resetsAt: Date;
  available: boolean;
  lookups: BucketUsageSummary;
  details: BucketUsageSummary;
  tokens: Readonly<{ used: number; limit: number }>;
}>;

/**
 * The smallest estimate a real request can have: every request has at least
 * one token, and costs are rounded up to whole micro-USD.
 */
const SMALLEST_ESTIMATE = { estimatedTokens: 1, estimatedCostMicroUsd: 1 } as const;

/**
 * Usage summary for GET /api/llm/usage. A bucket is `available` exactly when
 * the gateway's own reservation decision would accept a request with the
 * smallest possible estimate, and the kill switch is on. The next request's
 * real estimate is unknown here, so availability is optimistic: `false` means
 * certainly refused, `true` means possibly accepted.
 */
export function summarizeUsage(snapshot: UserUsageSnapshot, limits: LlmLimits, enabled: boolean, windows: UsageWindows): UsageSummary {
  const bucket = (name: QuotaBucket): BucketUsageSummary => {
    const decision = decideReservation(
      { userId: 'summary', bucket: name, ...SMALLEST_ESTIMATE },
      { bucketRequests: snapshot.requests[name], userTokens: snapshot.userTokens, dayCostMicroUsd: snapshot.dayCostMicroUsd, monthCostMicroUsd: snapshot.monthCostMicroUsd },
      limits,
      windows,
    );
    return { used: snapshot.requests[name], limit: limits.requestsPerDay[name], available: enabled && decision.kind === 'reserve' };
  };
  const lookups = bucket('lookup');
  const details = bucket('details');
  return {
    dayStart: windows.dayStart,
    resetsAt: windows.dayEnd,
    available: lookups.available || details.available,
    lookups,
    details,
    tokens: { used: snapshot.userTokens, limit: limits.tokensPerDay },
  };
}
