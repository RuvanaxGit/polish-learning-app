import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { LlmConfig } from '../../server/core/config';
import { createDatabaseClient } from '../../server/core/db/client';
import { createFakeProvider, createLlmModule } from '../../server/core/modules/llm/index';
import { LlmUnavailableError, QuotaExceededError } from '../../server/core/shared/errors';
import { createFixedClock } from '../support/fixed-clock';
import { resetDatabase } from '../support/reset-database';
import { requireTestDatabaseUrl } from '../support/test-database';

// Usage summary on PostgreSQL (Phase 3 step 3.7, GET /api/llm/usage): it sums
// exactly what the reservation counts, only for the caller, in UTC windows,
// and its `available` flag agrees with what the gateway then does.

const client = createDatabaseClient({ url: requireTestDatabaseUrl(), poolMax: 4 });
const db = client.db;

afterAll(async () => {
  await client.close();
});

beforeEach(async () => {
  await resetDatabase(db);
});

const limits = { requestsPerDay: { lookup: 30, details: 10 }, tokensPerDay: 1_000_000, dailyBudgetMicroUsd: 1_000_000, monthlyBudgetMicroUsd: 10_000_000 };
const baseConfig: LlmConfig = { provider: 'openai', apiKey: 'unused-in-tests', models: { fast: 'gpt-6-luna', detail: 'gpt-6.1-terra' }, enabled: true, limits };

function module(config: Partial<LlmConfig> = {}, now = '2026-11-21T12:00:00Z') {
  const clock = createFixedClock(now);
  // The fake provider: recorded fixtures or schema-valid placeholders, no network.
  return { clock, llm: createLlmModule({ db, config: { ...baseConfig, ...config }, clock, provider: createFakeProvider(), log: () => {} }) };
}

async function users(count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index++) {
    const result = await db.execute<{ id: string }>(sql`INSERT INTO "user" (name, email) VALUES ('Test', ${`usage${index}@example.com`}) RETURNING id`);
    if (!result.rows[0]) {
      throw new Error('insert failed');
    }
    ids.push(result.rows[0].id);
  }
  return ids;
}

async function chargedTokens(userId: string): Promise<number> {
  const result = await db.execute<{ n: number }>(sql`SELECT coalesce(sum(charged_tokens), 0)::int AS n FROM llm_usage WHERE user_id = ${userId}`);
  return result.rows[0]?.n ?? -1;
}

/** A ledger row written directly (charged = estimate, as the CHECKs require for counted statuses). */
async function ledgerRow(row: Readonly<{ userId: string | null; bucket?: 'lookup' | 'details'; status: string; tokens: number; cost: number; at: string }>) {
  const bucket = row.bucket ?? 'lookup';
  const at = new Date(row.at);
  await db.execute(sql`
    INSERT INTO llm_usage (user_id, feature, quota_bucket, model, prompt_version, status,
      estimated_tokens, estimated_cost_micro_usd, charged_tokens, charged_cost_micro_usd, created_at, finished_at)
    VALUES (${row.userId}, ${bucket}, ${bucket}, 'gpt-6-luna', 'test', ${row.status},
      ${row.tokens}, ${row.cost}, ${row.tokens}, ${row.cost}, ${at}, ${row.status === 'reserved' ? null : at})`);
}

const lookup = (word: string) => ({ key: word, language: 'ru' as const, morphRevision: 0 });

describe('usage summary', () => {
  it('matches the ledger for the caller only: cache hits and other users never count', async () => {
    const [alice = '', bob = ''] = await users(2);
    const { llm } = module();

    await llm.lookup(lookup('slowoa'), { userId: alice });
    await llm.lookup(lookup('slowob'), { userId: alice });
    await llm.lookup(lookup('slowoa'), { userId: alice }); // cache hit
    await llm.details({ lemma: 'pies', pos: 'noun', discriminator: 'm2', language: 'ru' }, { userId: alice });
    await llm.lookup(lookup('slowoc'), { userId: bob });
    await llm.lookup(lookup('slowoa'), { userId: bob }); // cache hit for bob too

    const summary = await llm.getUsageSummary(alice);
    expect(summary).toEqual({
      dayStart: new Date('2026-11-21T00:00:00Z'),
      resetsAt: new Date('2026-11-22T00:00:00Z'),
      available: true,
      lookups: { used: 2, limit: 30, available: true },
      details: { used: 1, limit: 10, available: true },
      tokens: { used: await chargedTokens(alice), limit: 1_000_000 },
    });
    expect(summary.tokens.used).toBeGreaterThan(0);
    expect(await llm.getUsageSummary(bob)).toMatchObject({ lookups: { used: 1 }, details: { used: 0 }, tokens: { used: await chargedTokens(bob) } });
  });

  it('becomes unavailable exactly when the gateway starts refusing, and refusals do not count', async () => {
    const [alice = ''] = await users(1);
    const { llm } = module({ limits: { ...limits, requestsPerDay: { lookup: 2, details: 10 } } });

    await llm.lookup(lookup('slowoa'), { userId: alice });
    expect((await llm.getUsageSummary(alice)).lookups).toEqual({ used: 1, limit: 2, available: true });
    await llm.lookup(lookup('slowob'), { userId: alice });

    const full = await llm.getUsageSummary(alice);
    expect(full).toMatchObject({ available: true, lookups: { used: 2, available: false }, details: { available: true } });
    await expect(llm.lookup(lookup('slowoc'), { userId: alice })).rejects.toBeInstanceOf(QuotaExceededError);
    expect((await llm.getUsageSummary(alice)).lookups.used).toBe(2);
  });

  it('counts in-flight reservations at their estimate and ignores uncounted statuses', async () => {
    const [alice = ''] = await users(1);
    const { llm } = module();
    await ledgerRow({ userId: alice, status: 'reserved', tokens: 2_500, cost: 900, at: '2026-11-21T11:00:00Z' });
    await ledgerRow({ userId: alice, status: 'abandoned', tokens: 2_500, cost: 900, at: '2026-11-21T11:00:01Z' });
    await ledgerRow({ userId: alice, bucket: 'details', status: 'failed', tokens: 1_000, cost: 300, at: '2026-11-21T11:00:02Z' });
    for (const status of ['cache_hit', 'deduplicated', 'refused_quota', 'refused_budget', 'refused_disabled']) {
      await ledgerRow({ userId: alice, status, tokens: 0, cost: 0, at: '2026-11-21T11:00:03Z' });
    }

    expect(await llm.getUsageSummary(alice)).toMatchObject({ lookups: { used: 2 }, details: { used: 1 }, tokens: { used: 6_000 } });
  });

  it('uses UTC day windows: yesterday\'s usage is not counted and the reset moves with the day', async () => {
    const [alice = ''] = await users(1);
    const { llm, clock } = module({}, '2026-11-21T23:59:59.999Z');
    await llm.lookup(lookup('slowoa'), { userId: alice });
    expect(await llm.getUsageSummary(alice)).toMatchObject({ lookups: { used: 1 }, resetsAt: new Date('2026-11-22T00:00:00Z') });

    clock.set('2026-11-22T00:00:00Z');
    expect(await llm.getUsageSummary(alice)).toMatchObject({
      dayStart: new Date('2026-11-22T00:00:00Z'),
      resetsAt: new Date('2026-11-23T00:00:00Z'),
      lookups: { used: 0 },
      tokens: { used: 0 },
    });
  });

  it('is unavailable once the global budget is spent by others, as the gateway then answers 503', async () => {
    const [alice = '', bob = ''] = await users(2);
    const { llm } = module();
    await ledgerRow({ userId: bob, status: 'succeeded', tokens: 10_000, cost: 999_999, at: '2026-11-21T10:00:00Z' });
    expect((await llm.getUsageSummary(alice)).available).toBe(true);

    await ledgerRow({ userId: null, status: 'succeeded', tokens: 10, cost: 1, at: '2026-11-21T10:00:01Z' }); // a system job
    const spent = await llm.getUsageSummary(alice);
    expect(spent).toMatchObject({ available: false, lookups: { used: 0, available: false }, details: { used: 0, available: false }, tokens: { used: 0 } });
    await expect(llm.lookup(lookup('slowoa'), { userId: alice })).rejects.toBeInstanceOf(LlmUnavailableError);
  });

  it('is unavailable while the kill switch is off, still reporting usage, and writes nothing', async () => {
    const [alice = ''] = await users(1);
    await ledgerRow({ userId: alice, status: 'succeeded', tokens: 1_000, cost: 100, at: '2026-11-21T09:00:00Z' });
    const { llm } = module({ enabled: false });

    expect(await llm.getUsageSummary(alice)).toMatchObject({ available: false, lookups: { used: 1, available: false } });
    const rows = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM llm_usage`);
    expect(rows.rows[0]?.n).toBe(1);
  });
});
