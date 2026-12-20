import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabaseClient } from '../../server/core/db/client';
import { createDrizzleLlmStore } from '../../server/core/modules/llm/index';
import { createOperationsRunner } from '../support/operations-sql';
import { resetDatabase } from '../support/reset-database';
import { requireTestDatabaseUrl } from '../support/test-database';

// Operator abandonment vs. late provider settlement (step 3.10 verification).
// `abandon-reservation` (docs/operations.sql) races the gateway store's
// idempotent settlement on the same reserved row: exactly one settlement may
// win, the charge is never added twice, and the ledger CHECKs hold.

const testUrl = requireTestDatabaseUrl();
const client = createDatabaseClient({ url: testUrl, poolMax: 12 });
const pool = new Pool({ connectionString: testUrl, max: 6 });
const db = client.db;
const store = createDrizzleLlmStore(db);
const { run } = createOperationsRunner(pool);

const limits = { requestsPerDay: { lookup: 1_000, details: 1_000 }, tokensPerDay: 10_000_000, dailyBudgetMicroUsd: 1_000_000_000, monthlyBudgetMicroUsd: 1_000_000_000 };
const ESTIMATE = { tokens: 3_000, cost: 900 };

afterAll(async () => {
  await pool.end();
  await client.close();
});

beforeEach(async () => {
  await resetDatabase(db);
});

const keyOf = (seed: string) => createHash('sha256').update(seed).digest('hex');

/** A real reservation through the store, accounted `ageMs` ago (the store writes created_at from the clock time it is given). */
async function reserve(seed: string, ageMs: number): Promise<string> {
  const result = await store.reserve({
    userId: null, feature: 'lookup', bucket: 'lookup', model: 'gpt-6-luna', promptVersion: 'stale-test', cacheKey: keyOf(seed),
    estimatedTokens: ESTIMATE.tokens, estimatedCostMicroUsd: ESTIMATE.cost, at: new Date(Date.now() - ageMs),
  }, limits);
  if (result.kind !== 'reserved') {
    throw new Error('reservation refused');
  }
  return result.usageId;
}

function settlement(status: 'succeeded' | 'failed', chargedCostMicroUsd: number) {
  return { status, chargedTokens: chargedCostMicroUsd, chargedCostMicroUsd, inputTokens: 1_000, cachedInputTokens: 0, outputTokens: 200, latencyMs: 4_000, errorCode: status === 'failed' ? 'timeout' : null, at: new Date() };
}

const entry = (seed: string) => ({ cacheKey: keyOf(seed), feature: 'lookup' as const, promptVersion: 'stale-test', model: 'gpt-6-luna', targetLanguage: 'ru', input: { seed }, output: { seed }, isNegative: false });

async function row(id: string) {
  const [result] = (await db.execute<{ status: string; charged: string; estimated: string; finished: boolean }>(sql`
    SELECT status, charged_cost_micro_usd::text AS charged, estimated_cost_micro_usd::text AS estimated, finished_at IS NOT NULL AS finished
    FROM llm_usage WHERE id = ${id}`)).rows;
  return result;
}

/** The accounting invariants of ARCHITECTURE 9.2.1, checked over the whole ledger (the CHECK constraints enforce them on write). */
async function ledgerInvariantViolations(): Promise<number> {
  const [result] = (await db.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM llm_usage
    WHERE (status = 'reserved') <> (finished_at IS NULL)
       OR (status IN ('reserved', 'abandoned') AND (charged_tokens <> estimated_tokens OR charged_cost_micro_usd <> estimated_cost_micro_usd))
       OR charged_cost_micro_usd < 0`)).rows;
  return result?.n ?? -1;
}

const twoHours = 2 * 60 * 60 * 1000;

describe('stale reservations: approved abandonment conditions', () => {
  it('abandons only a reservation older than 10 minutes that is still reserved; the charge stays the estimate', async () => {
    const young = await reserve('young', 60_000);
    const stale = await reserve('stale', twoHours);
    const settled = await reserve('settled', twoHours);
    expect(await store.settleFailure(settled, settlement('failed', 400))).toBe(true);

    expect(await run('abandon-reservation', { usage_id: young })).toEqual([]);
    expect(await run('abandon-reservation', { usage_id: settled })).toEqual([]);
    expect(await run('abandon-reservation', { usage_id: stale })).toHaveLength(1);

    expect(await row(young)).toMatchObject({ status: 'reserved', charged: '900', finished: false });
    expect(await row(settled)).toMatchObject({ status: 'failed', charged: '400' });
    expect(await row(stale)).toMatchObject({ status: 'abandoned', charged: '900', estimated: '900', finished: true });
    expect(await ledgerInvariantViolations()).toBe(0);
  });
});

describe('stale reservations: abandonment racing late settlement', () => {
  it('a late settlement after abandonment replaces the estimate once (never adds to it); repeats change nothing', async () => {
    const id = await reserve('late', twoHours);
    expect(await run('abandon-reservation', { usage_id: id })).toHaveLength(1);

    const first = await store.settleSuccess(id, settlement('succeeded', 650), entry('late'));
    expect(first.settled).toBe(true);
    expect(await row(id)).toMatchObject({ status: 'succeeded', charged: '650' });

    // Repeated settlement and repeated abandonment are no-ops.
    expect(await store.settleFailure(id, settlement('failed', 900))).toBe(false);
    expect((await store.settleSuccess(id, settlement('succeeded', 111), entry('late'))).settled).toBe(false);
    expect(await run('abandon-reservation', { usage_id: id })).toEqual([]);
    expect(await row(id)).toMatchObject({ status: 'succeeded', charged: '650' });
    expect(await ledgerInvariantViolations()).toBe(0);
  });

  it('under concurrency exactly one settlement wins and the row is charged exactly that settlement', async () => {
    for (let round = 0; round < 10; round++) {
      const seed = `race-${round}`;
      const id = await reserve(seed, twoHours);
      const charges = { successA: 500, successB: 600, failure: 900 };

      const results = await Promise.all([
        run('abandon-reservation', { usage_id: id }).then(rows => ({ kind: 'abandon' as const, changed: rows.length === 1 })),
        run('abandon-reservation', { usage_id: id }).then(rows => ({ kind: 'abandon' as const, changed: rows.length === 1 })),
        store.settleSuccess(id, settlement('succeeded', charges.successA), entry(seed)).then(result => ({ kind: 'settle' as const, changed: result.settled, charge: charges.successA })),
        store.settleSuccess(id, settlement('succeeded', charges.successB), entry(seed)).then(result => ({ kind: 'settle' as const, changed: result.settled, charge: charges.successB })),
        store.settleFailure(id, settlement('failed', charges.failure)).then(changed => ({ kind: 'settle' as const, changed, charge: charges.failure })),
        store.settleFailure(id, settlement('failed', charges.failure)).then(changed => ({ kind: 'settle' as const, changed, charge: charges.failure })),
      ]);

      const winners = results.filter(result => result.kind === 'settle' && result.changed);
      expect(winners).toHaveLength(1);
      const winner = winners[0];
      const final = await row(id);
      expect(final?.status).not.toBe('reserved');
      expect(final?.status).not.toBe('abandoned');
      expect(Number(final?.charged)).toBe(winner?.kind === 'settle' ? winner.charge : -1);
      // At most one abandonment took effect, and only if it ran before the settlement.
      expect(results.filter(result => result.kind === 'abandon' && result.changed).length).toBeLessThanOrEqual(1);
    }
    // Ten rows, each charged exactly once: the ledger total is the sum of ten single charges.
    const [total] = (await db.execute<{ rows: number; charged: string }>(sql`SELECT count(*)::int AS rows, sum(charged_cost_micro_usd)::text AS charged FROM llm_usage`)).rows;
    expect(total?.rows).toBe(10);
    expect(Number(total?.charged)).toBeLessThanOrEqual(10 * 900);
    expect(await ledgerInvariantViolations()).toBe(0);
  });
});
