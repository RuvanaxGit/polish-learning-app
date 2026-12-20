import { describe, expect, it } from 'vitest';
import { decideReservation, usageWindows } from './quota';
import type { LlmLimits } from './quota';
import { summarizeUsage } from './usage-summary';
import type { UserUsageSnapshot } from './usage-summary';

const limits: LlmLimits = { requestsPerDay: { lookup: 30, details: 10 }, tokensPerDay: 50_000, dailyBudgetMicroUsd: 1_000_000, monthlyBudgetMicroUsd: 10_000_000 };
const windows = usageWindows(new Date('2026-11-21T23:59:59.999Z'));
const idle: UserUsageSnapshot = { requests: { lookup: 0, details: 0 }, userTokens: 0, dayCostMicroUsd: 0, monthCostMicroUsd: 0 };

const summary = (snapshot: Partial<UserUsageSnapshot>, enabled = true) => summarizeUsage({ ...idle, ...snapshot }, limits, enabled, windows);

describe('summarizeUsage', () => {
  it('reports counts, limits, and the UTC day with its reset instant', () => {
    expect(summary({ requests: { lookup: 3, details: 1 }, userTokens: 4_200 })).toEqual({
      dayStart: new Date('2026-11-21T00:00:00Z'),
      resetsAt: new Date('2026-11-22T00:00:00Z'),
      available: true,
      lookups: { used: 3, limit: 30, available: true },
      details: { used: 1, limit: 10, available: true },
      tokens: { used: 4_200, limit: 50_000 },
    });
  });

  it('makes a bucket unavailable exactly at its count limit, independently of the other bucket', () => {
    expect(summary({ requests: { lookup: 29, details: 0 } }).lookups.available).toBe(true);
    const full = summary({ requests: { lookup: 30, details: 0 } });
    expect(full.lookups).toEqual({ used: 30, limit: 30, available: false });
    expect(full.details.available).toBe(true);
    expect(full.available).toBe(true);
  });

  it('makes both buckets unavailable once the token limit is reached (any estimate exceeds it)', () => {
    expect(summary({ userTokens: 49_999 }).available).toBe(true);
    const spent = summary({ userTokens: 50_000 });
    expect([spent.lookups.available, spent.details.available, spent.available]).toEqual([false, false, false]);
    // Actual usage above the estimate can push tokens past the limit; reported truthfully.
    expect(summary({ userTokens: 51_234 }).tokens).toEqual({ used: 51_234, limit: 50_000 });
  });

  it('is unavailable when a global budget is spent, without exposing the amounts', () => {
    expect(summary({ dayCostMicroUsd: 999_999 }).available).toBe(true);
    expect(summary({ dayCostMicroUsd: 1_000_000 }).available).toBe(false);
    expect(summary({ monthCostMicroUsd: 10_000_000 }).available).toBe(false);
    expect(JSON.stringify(summary({ dayCostMicroUsd: 123_456 }))).not.toContain('123456');
  });

  it('is unavailable while the kill switch is off, still reporting usage', () => {
    const disabled = summary({ requests: { lookup: 2, details: 0 } }, false);
    expect(disabled).toMatchObject({ available: false, lookups: { used: 2, available: false }, details: { available: false } });
  });

  it('agrees with the gateway reservation decision for the smallest possible request', () => {
    // `available` is defined as: a request with the smallest estimate would be reserved.
    const snapshots: UserUsageSnapshot[] = [
      idle,
      { ...idle, requests: { lookup: 30, details: 9 } },
      { ...idle, requests: { lookup: 0, details: 10 } },
      { ...idle, userTokens: 49_999 },
      { ...idle, userTokens: 50_000 },
      { ...idle, dayCostMicroUsd: 999_999 },
      { ...idle, dayCostMicroUsd: 1_000_000 },
      { ...idle, monthCostMicroUsd: 9_999_999 },
      { ...idle, monthCostMicroUsd: 10_000_000 },
    ];
    for (const snapshot of snapshots) {
      const result = summarizeUsage(snapshot, limits, true, windows);
      for (const [bucket, view] of [['lookup', result.lookups], ['details', result.details]] as const) {
        const decision = decideReservation(
          { userId: 'u', bucket, estimatedTokens: 1, estimatedCostMicroUsd: 1 },
          { bucketRequests: snapshot.requests[bucket], userTokens: snapshot.userTokens, dayCostMicroUsd: snapshot.dayCostMicroUsd, monthCostMicroUsd: snapshot.monthCostMicroUsd },
          limits,
          windows,
        );
        expect(view.available).toBe(decision.kind === 'reserve');
      }
    }
  });
});
