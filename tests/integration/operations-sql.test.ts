import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LlmConfig } from '../../server/core/config';
import { createDatabaseClient } from '../../server/core/db/client';
import { createDictionaryModule } from '../../server/core/modules/dictionary/index';
import type { LookupWordResult } from '../../server/core/modules/dictionary/index';
import { createDrizzleLlmStore, createFakeProvider, createLlmModule } from '../../server/core/modules/llm/index';
import type { LlmProvider, ProviderRequest, ProviderResult } from '../../server/core/modules/llm/index';
import { createFixedClock } from '../support/fixed-clock';
import { createOperationsRunner } from '../support/operations-sql';
import { resetDatabase } from '../support/reset-database';
import { requireTestDatabaseUrl } from '../support/test-database';

// Executes every block of docs/operations.sql against the *_test database
// (plan R2-3 test list, step 3.9). Blocks are parsed from their `-- @block`
// markers; psql variables (:'name') become bound parameters, so the SQL text
// under test is exactly what an operator runs (tests/support/operations-sql.ts).
// Data comes from the real dictionary and llm modules with the fake provider:
// no network.

const testUrl = requireTestDatabaseUrl();
const pool = new Pool({ connectionString: testUrl, max: 2 });
const client = createDatabaseClient({ url: testUrl, poolMax: 4 });
const db = client.db;
const { blocks, executed, run } = createOperationsRunner(pool);

async function query<T extends Record<string, unknown>>(statement: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.execute<T>(statement)).rows as T[];
}

/** Fake provider that counts calls per schema. */
function countingProvider() {
  const fake = createFakeProvider();
  const calls: Record<string, number> = {};
  const provider: LlmProvider = {
    id: 'counting-fake',
    async complete<T>(request: ProviderRequest<T>): Promise<ProviderResult<T>> {
      calls[request.schemaName] = (calls[request.schemaName] ?? 0) + 1;
      return fake.complete(request);
    },
  };
  return { provider, calls };
}

const limits = { requestsPerDay: { lookup: 1_000, details: 1_000 }, tokensPerDay: 10_000_000, dailyBudgetMicroUsd: 100_000_000, monthlyBudgetMicroUsd: 1_000_000_000 };
const config: LlmConfig = { provider: 'openai', apiKey: 'unused-in-tests', models: { fast: 'gpt-6-luna', detail: 'gpt-6.1-terra' }, enabled: true, limits };
const { provider, calls } = countingProvider();
const llm = createLlmModule({ db, config, clock: createFixedClock('2026-11-21T12:00:00Z'), provider, log: () => {} });
const dictionary = createDictionaryModule({ db, llm });
let userId = '';

function analyses(result: LookupWordResult) {
  if (result.status !== 'ok') {
    throw new Error(`unexpected ${result.status}`);
  }
  return result.analyses;
}

beforeAll(async () => {
  await resetDatabase(db);
  const result = await db.execute<{ id: string }>(sql`INSERT INTO "user" (name, email) VALUES ('Operator Test', 'ops-user@example.com') RETURNING id`);
  userId = result.rows[0]?.id ?? '';
});

afterAll(async () => {
  await pool.end();
  await client.close();
});

describe('docs/operations.sql', () => {
  it('has well-formed blocks with a mode label', () => {
    const text = readFileSync(resolve(import.meta.dirname, '../../docs/operations.sql'), 'utf8');
    expect(blocks.size).toBe(17);
    for (const name of blocks.keys()) {
      expect(text).toMatch(new RegExp(`-- @block ${name}\\n-- \\[(READ ONLY|MUTATES)\\]`, 'u'));
    }
    // Mutations are transactions; read-only blocks are single SELECTs.
    for (const block of blocks.values()) {
      const mutates = block.statements.some(statement => /^(UPDATE|DELETE|INSERT)/u.test(statement));
      if (mutates) {
        expect(block.statements[0]).toBe('BEGIN');
        expect(block.statements.at(-1)).toBe('COMMIT');
      }
      else {
        expect(block.statements).toHaveLength(1);
        expect(block.statements[0]).toMatch(/^SELECT/u);
      }
    }
  });

  it('users and access: invite, list sessions, remove access, delete account', async () => {
    const [user] = await query<{ id: string }>(sql`INSERT INTO "user" (name, email) VALUES ('Friend', 'friend@example.com') RETURNING id`);
    await db.execute(sql`INSERT INTO session (token, user_id, expires_at) VALUES ('ops-test-token', ${user?.id}, now() + interval '1 day')`);

    await run('invite-user', { email: '  Friend@Example.com ' });
    expect(await query(sql`SELECT email FROM allowed_emails`)).toEqual([{ email: 'friend@example.com' }]);
    expect(await run('list-sessions', { email: 'FRIEND@example.com' })).toHaveLength(1);

    await run('remove-access', { email: 'friend@example.com' });
    expect(await query(sql`SELECT email FROM allowed_emails`)).toEqual([]);
    expect(await run('list-sessions', { email: 'friend@example.com' })).toHaveLength(0);

    await run('delete-account', { email: 'Friend@example.com' });
    expect(await query(sql`SELECT id FROM "user" WHERE email = 'friend@example.com'`)).toEqual([]);
  });

  it('invalidate-analysis tombstones once, never twice, and the next search regenerates under the new revision', async () => {
    analyses(await dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId }));
    expect(calls.polish_lookup).toBe(1);
    const before = await run('inspect-analysis', { form: '  PSA ' });
    expect(before.length).toBeGreaterThan(0);
    expect(before.every(row => row.state === 'active' && row.revision === 0 && row.lemma === 'pies')).toBe(true);

    expect(await run('invalidate-analysis', { form: ' Psa ' })).toEqual([expect.objectContaining({ form_key: 'psa', revision: 1 })]);
    // Idempotent: nothing active is left, so a repeat changes nothing and the revision stays.
    expect(await run('invalidate-analysis', { form: 'psa' })).toEqual([]);
    expect((await run('inspect-analysis', { form: 'psa' }))[0]).toMatchObject({ state: 'invalidated', revision: 1 });

    const regenerated = analyses(await dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId }));
    expect(calls.polish_lookup).toBe(2); // the old cached output (revision 0) was bypassed
    expect(regenerated.length).toBeGreaterThan(0);
    expect((await run('inspect-analysis', { form: 'psa' }))[0]).toMatchObject({ state: 'active', revision: 1 });
  });

  it('invalidate-translation tombstones once; only a refill for the new revision replaces it', async () => {
    const rows = await run('inspect-translations', { lemma: 'Pies' });
    const ru = rows.find(row => row.language === 'ru');
    expect(ru).toMatchObject({ state: 'active', revision: 0 });
    const lexemeId = String(ru?.lexeme_id);

    expect(await run('invalidate-translation', { lexeme_id: lexemeId, language: 'ru' })).toEqual([{ lexeme_id: lexemeId, language: 'ru', revision: 1 }]);
    expect(await run('invalidate-translation', { lexeme_id: lexemeId, language: 'ru' })).toEqual([]);

    const shortTranslationsBefore = calls.polish_short_translations ?? 0;
    const warm = analyses(await dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId }));
    expect(calls.polish_short_translations).toBe(shortTranslationsBefore + 1);
    expect(warm.every(entry => entry.translation !== null)).toBe(true);
    expect((await run('inspect-translations', { lemma: 'pies' })).find(row => row.language === 'ru')).toMatchObject({ state: 'active', revision: 1 });
  });

  it('invalidate-details tombstones only an active details entry; the next request regenerates it', async () => {
    const [lexeme] = await query<{ id: string }>(sql`SELECT id FROM lexemes WHERE lemma_key = 'pies'`);
    const first = await dictionary.getDetails({ lexemeId: lexeme?.id ?? '', translationLanguage: 'ru', userId });
    const again = await dictionary.getDetails({ lexemeId: lexeme?.id ?? '', translationLanguage: 'ru', userId }); // a cache hit
    expect(again.cacheId).toBe(first.cacheId);
    expect(calls.polish_details_noun).toBe(1);

    const [lookupEntry] = await query<{ id: string }>(sql`SELECT id FROM llm_cache WHERE feature = 'lookup' LIMIT 1`);
    expect(await run('invalidate-details', { cache_id: lookupEntry?.id ?? '' })).toEqual([]); // not a details entry
    expect(await run('invalidate-details', { cache_id: first.cacheId })).toEqual([expect.objectContaining({ id: first.cacheId })]);
    expect(await run('invalidate-details', { cache_id: first.cacheId })).toEqual([]);

    const regenerated = await dictionary.getDetails({ lexemeId: lexeme?.id ?? '', translationLanguage: 'ru', userId });
    expect(calls.polish_details_noun).toBe(2);
    expect(regenerated.cacheId).not.toBe(first.cacheId);
  });

  it('open-reports lists reports; close-report closes one open report with a valid status only', async () => {
    const [lexeme] = await query<{ id: string }>(sql`SELECT id FROM lexemes WHERE lemma_key = 'pies'`);
    const report = await dictionary.reportContent({ userId, targetType: 'lexeme', targetId: lexeme?.id ?? '', reason: 'wrong gender' });
    expect(await run('open-reports')).toEqual([expect.objectContaining({ report_id: report.id, target_type: 'lexeme', reason: 'wrong gender', open_reports_on_target: '1' })]);

    expect(await run('close-report', { report_id: report.id, status: 'deleted' })).toEqual([]);
    expect(await run('close-report', { report_id: report.id, status: 'resolved' })).toEqual([expect.objectContaining({ id: report.id, status: 'resolved' })]);
    expect(await run('close-report', { report_id: report.id, status: 'dismissed' })).toEqual([]);
    expect(await run('open-reports')).toEqual([]);
  });

  it('spend and cache-hit queries match the ledger and respect the UTC window', async () => {
    const window = { from: '2026-11-21', to: '2026-11-22' };
    const [ledger] = await query<{ cost: string; counted: number; tokens: string }>(sql`
      SELECT sum(charged_cost_micro_usd)::text AS cost, sum(charged_tokens)::text AS tokens,
             count(*) FILTER (WHERE status IN ('reserved', 'succeeded', 'failed', 'abandoned'))::int AS counted
      FROM llm_usage`);

    const byDay = await run('spend-by-day', window);
    expect(byDay).toHaveLength(1);
    // node-postgres turns a SQL date into a local-midnight Date.
    const day = byDay[0]?.day;
    expect(day instanceof Date ? `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}` : day).toBe('2026-11-21');
    expect(Number(byDay[0]?.charged_usd)).toBeCloseTo(Number(ledger?.cost) / 1e6, 4);
    expect(Number(byDay[0]?.counted_requests)).toBe(ledger?.counted);
    expect(String(byDay[0]?.charged_tokens)).toBe(ledger?.tokens);

    const byUser = await run('spend-by-user-day', window);
    expect(byUser).toEqual([expect.objectContaining({ user_id: userId, details: '2' })]);
    const byModel = await run('spend-by-model', window);
    expect(byModel.map(row => `${String(row.feature)}:${String(row.model)}`)).toEqual(['details:gpt-6.1-terra', 'lookup:gpt-6-luna', 'short_translation:gpt-6-luna']);

    const cache = await run('cache-hit-rate', window);
    // details: 2 provider calls (first + regeneration) and 1 cache hit → 33.3 %.
    expect(cache.find(row => row.feature === 'details')).toMatchObject({ cache_hits: '1', provider_calls: '2', cache_hit_pct: '33.3' });

    expect(await run('spend-by-day', { from: '2026-11-22', to: '2026-11-23' })).toEqual([]);
  });

  it('stale reservations: inspection has a 10-minute floor; abandoning is per row and leaves the charge unchanged', async () => {
    const insert = async (status: string, age: string) => {
      const [row] = await query<{ id: string }>(sql`
        INSERT INTO llm_usage (user_id, feature, quota_bucket, model, prompt_version, status,
          estimated_tokens, estimated_cost_micro_usd, charged_tokens, charged_cost_micro_usd, created_at, finished_at)
        VALUES (${userId}, 'lookup', 'lookup', 'gpt-6-luna', 'ops-test', ${status}, 3000, 900, 3000, 900,
          now() - ${age}::interval, CASE WHEN ${status} = 'reserved' THEN NULL ELSE now() END)
        RETURNING id`);
      return row?.id ?? '';
    };
    const stale = await insert('reserved', '2 hours');
    const young = await insert('reserved', '1 minute');
    await insert('succeeded', '3 hours');

    // A threshold below the floor still only lists reservations older than 10 minutes.
    expect((await run('stale-reservations', { older_than: '1 second' })).map(row => row.usage_id)).toEqual([stale]);

    expect(await run('abandon-reservation', { usage_id: young })).toEqual([]);
    expect(await run('abandon-reservation', { usage_id: stale })).toEqual([expect.objectContaining({ id: stale, charged_tokens: 3000, charged_cost_micro_usd: '900' })]);
    expect(await run('abandon-reservation', { usage_id: stale })).toEqual([]);
    expect(await query(sql`SELECT status, charged_cost_micro_usd::text AS cost FROM llm_usage WHERE id = ${stale}`)).toEqual([{ status: 'abandoned', cost: '900' }]);
    expect(await query(sql`SELECT status FROM llm_usage WHERE id = ${young}`)).toEqual([{ status: 'reserved' }]);

    // A late settlement still wins over the operator's bookkeeping.
    const settled = await createDrizzleLlmStore(db).settleFailure(stale, {
      status: 'failed', chargedTokens: 2000, chargedCostMicroUsd: 500, inputTokens: 1500, cachedInputTokens: 0, outputTokens: 500, latencyMs: 9000, errorCode: 'timeout', at: new Date(),
    });
    expect(settled).toBe(true);
    expect(await query(sql`SELECT status FROM llm_usage WHERE id = ${stale}`)).toEqual([{ status: 'failed' }]);
  });

  it('executed every block in the file', () => {
    expect([...executed].sort()).toEqual([...blocks.keys()].sort());
  });
});
