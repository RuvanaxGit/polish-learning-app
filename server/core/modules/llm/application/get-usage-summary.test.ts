import { describe, expect, it } from 'vitest';
import { createFixedClock } from '../../../../../tests/support/fixed-clock';
import type { LlmLimits, UsageWindows } from '../domain/quota';
import type { UserUsageSnapshot } from '../domain/usage-summary';
import { getUsageSummary } from './get-usage-summary';

const limits: LlmLimits = { requestsPerDay: { lookup: 30, details: 10 }, tokensPerDay: 50_000, dailyBudgetMicroUsd: 1_000_000, monthlyBudgetMicroUsd: 10_000_000 };

function reader(snapshot: UserUsageSnapshot) {
  const calls: { userId: string; windows: UsageWindows }[] = [];
  return {
    calls,
    store: {
      async readUsage(userId: string, windows: UsageWindows) {
        calls.push({ userId, windows });
        return snapshot;
      },
    },
  };
}

describe('getUsageSummary', () => {
  it('reads only the caller\'s usage in the UTC windows of the injected clock', async () => {
    const { store, calls } = reader({ requests: { lookup: 4, details: 2 }, userTokens: 9_000, dayCostMicroUsd: 10, monthCostMicroUsd: 20 });
    const clock = createFixedClock('2026-11-30T23:30:00-02:00'); // 2026-12-01T01:30Z
    const summary = await getUsageSummary({ store, clock, enabled: true, limits })('user-1');

    expect(calls).toEqual([{
      userId: 'user-1',
      windows: {
        dayStart: new Date('2026-12-01T00:00:00Z'),
        dayEnd: new Date('2026-12-02T00:00:00Z'),
        monthStart: new Date('2026-12-01T00:00:00Z'),
        monthEnd: new Date('2027-01-01T00:00:00Z'),
      },
    }]);
    expect(summary).toMatchObject({ resetsAt: new Date('2026-12-02T00:00:00Z'), available: true, lookups: { used: 4, limit: 30 }, details: { used: 2, limit: 10 } });
  });

  it('reports the kill switch as unavailable', async () => {
    const { store } = reader({ requests: { lookup: 0, details: 0 }, userTokens: 0, dayCostMicroUsd: 0, monthCostMicroUsd: 0 });
    const summary = await getUsageSummary({ store, clock: createFixedClock('2026-11-21T12:00:00Z'), enabled: false, limits })('user-1');
    expect(summary.available).toBe(false);
  });
});
