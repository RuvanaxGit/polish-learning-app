import { describe, expect, it } from 'vitest';
import { decideReservation, usageWindows } from './quota';
import type { LlmLimits, UsageSnapshot } from './quota';

const limits: LlmLimits = { requestsPerDay: { lookup: 30, details: 10 }, tokensPerDay: 50_000, dailyBudgetMicroUsd: 1_000_000, monthlyBudgetMicroUsd: 10_000_000 };
const idle: UsageSnapshot = { bucketRequests: 0, userTokens: 0, dayCostMicroUsd: 0, monthCostMicroUsd: 0 };
const ask = { userId: 'user-1', bucket: 'details', estimatedTokens: 5_000, estimatedCostMicroUsd: 25_000 } as const;

describe('usageWindows (UTC)', () => {
  it('uses [00:00 UTC, next 00:00 UTC) and the UTC calendar month', () => {
    expect(usageWindows(new Date('2026-11-20T23:59:59.999Z'))).toEqual({
      dayStart: new Date('2026-11-20T00:00:00Z'), dayEnd: new Date('2026-11-21T00:00:00Z'),
      monthStart: new Date('2026-11-01T00:00:00Z'), monthEnd: new Date('2026-12-01T00:00:00Z'),
    });
    expect(usageWindows(new Date('2026-11-21T00:00:00.000Z')).dayStart).toEqual(new Date('2026-11-21T00:00:00Z'));
  });

  it('rolls over months and years, independent of the server time zone', () => {
    expect(usageWindows(new Date('2026-12-31T23:30:00Z'))).toMatchObject({ dayEnd: new Date('2027-01-01T00:00:00Z'), monthEnd: new Date('2027-01-01T00:00:00Z') });
    expect(usageWindows(new Date('2027-01-01T00:00:00Z'))).toMatchObject({ monthStart: new Date('2027-01-01T00:00:00Z') });
    // 23:30 in Warsaw on 2026-11-20 is 22:30 UTC: still 2026-11-20 in UTC.
    expect(usageWindows(new Date('2026-11-20T23:30:00+01:00')).dayStart).toEqual(new Date('2026-11-20T00:00:00Z'));
    expect(usageWindows(new Date('2028-02-29T12:00:00Z')).monthEnd).toEqual(new Date('2028-03-01T00:00:00Z'));
  });
});

describe('decideReservation', () => {
  const windows = usageWindows(new Date('2026-11-20T12:00:00Z'));

  it('reserves while every limit has room, including exactly reaching a limit', () => {
    expect(decideReservation(ask, idle, limits, windows)).toEqual({ kind: 'reserve' });
    expect(decideReservation(ask, { bucketRequests: 9, userTokens: 45_000, dayCostMicroUsd: 975_000, monthCostMicroUsd: 9_975_000 }, limits, windows)).toEqual({ kind: 'reserve' });
  });

  it('refuses the user quota (request count, then tokens) with the next UTC midnight', () => {
    const quota = { kind: 'refuse_quota', resetsAt: new Date('2026-11-21T00:00:00Z') };
    expect(decideReservation(ask, { ...idle, bucketRequests: 10 }, limits, windows)).toEqual(quota);
    expect(decideReservation(ask, { ...idle, userTokens: 45_001 }, limits, windows)).toEqual(quota);
    // The lookup bucket has its own count.
    expect(decideReservation({ ...ask, bucket: 'lookup' }, { ...idle, bucketRequests: 10 }, limits, windows)).toEqual({ kind: 'reserve' });
  });

  it('refuses the global budget (day, then month) as unavailable, not as a quota', () => {
    expect(decideReservation(ask, { ...idle, dayCostMicroUsd: 975_001 }, limits, windows)).toEqual({ kind: 'refuse_budget' });
    expect(decideReservation(ask, { ...idle, monthCostMicroUsd: 9_975_001 }, limits, windows)).toEqual({ kind: 'refuse_budget' });
  });

  it('checks the user quota before the budget, and skips user checks for system jobs', () => {
    const everythingFull = { bucketRequests: 99, userTokens: 99_999, dayCostMicroUsd: 2_000_000, monthCostMicroUsd: 20_000_000 };
    expect(decideReservation(ask, everythingFull, limits, windows).kind).toBe('refuse_quota');
    expect(decideReservation({ ...ask, userId: null }, { ...everythingFull, dayCostMicroUsd: 0, monthCostMicroUsd: 0 }, limits, windows)).toEqual({ kind: 'reserve' });
    expect(decideReservation({ ...ask, userId: null }, everythingFull, limits, windows)).toEqual({ kind: 'refuse_budget' });
  });

  it('a zero limit refuses everything in that dimension', () => {
    expect(decideReservation(ask, idle, { ...limits, requestsPerDay: { lookup: 30, details: 0 } }, windows).kind).toBe('refuse_quota');
    expect(decideReservation(ask, idle, { ...limits, dailyBudgetMicroUsd: 0 }, windows).kind).toBe('refuse_budget');
  });
});
