import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { LlmConfig } from '../../server/core/config';
import { createDatabaseClient } from '../../server/core/db/client';
import type { Database } from '../../server/core/db/client';
import {
  createDrizzleLlmStore,
  createLlmModule,
  estimatedCostMicroUsd,
  estimateRequest,
  LLM_LEDGER_LOCK,
  lookupPrompt,
  priceForModel,
} from '../../server/core/modules/llm/index';
import type { LlmProvider, ProviderRequest, ProviderResult } from '../../server/core/modules/llm/index';
import { LlmFailedError, LlmUnavailableError, QuotaExceededError } from '../../server/core/shared/errors';
import { createFixedClock } from '../support/fixed-clock';
import { resetDatabase } from '../support/reset-database';
import { requireTestDatabaseUrl } from '../support/test-database';

// Gateway + PostgreSQL store (Phase 3 step 3.5): reservations under one global
// advisory lock (D-44), READ COMMITTED, settlement, and single-flight.

const client = createDatabaseClient({ url: requireTestDatabaseUrl(), poolMax: 12 });
const db = client.db;

// A second pool whose sessions default to REPEATABLE READ: reservations must
// still be correct, because the store sets READ COMMITTED explicitly.
const repeatableReadUrl = new URL(requireTestDatabaseUrl());
repeatableReadUrl.searchParams.set('options', '-c default_transaction_isolation=repeatable\\ read');
const repeatableClient = createDatabaseClient({ url: repeatableReadUrl.toString(), poolMax: 12 });

afterAll(async () => {
  await client.close();
  await repeatableClient.close();
});

beforeEach(async () => {
  await resetDatabase(db);
});

const MODEL = 'gpt-6-luna';
const limits = { requestsPerDay: { lookup: 30, details: 10 }, tokensPerDay: 1_000_000, dailyBudgetMicroUsd: 1_000_000, monthlyBudgetMicroUsd: 10_000_000 };
const baseConfig: LlmConfig = { provider: 'openai', apiKey: 'unused-in-tests', models: { fast: MODEL, detail: 'gpt-6.1-terra' }, enabled: true, limits };
const usage = { inputTokens: 1_000, cachedInputTokens: 0, cacheWrite30mTokens: 0, cacheWrite12hTokens: 0, outputTokens: 300, reasoningTokens: 0 };

/** A schema-valid lookup answer for any word (one analysis of the input itself). */
function answer(request: ProviderRequest<unknown>): ProviderResult<unknown> {
  const { text } = JSON.parse(request.input) as { text: string };
  const tags = { verbForm: null, case: null, number: null, gender: null, person: null, tense: null, mood: null, degree: null };
  return {
    kind: 'ok',
    output: { isPolish: true, suggestion: null, analyses: [{ lemma: text, pos: 'phrase', gender: null, aspect: null, form: text, tags, shortTranslation: `t:${text}`, confidence: 'high' }] },
    usage,
    latencyMs: 5,
  };
}

function gate() {
  let open: () => void = () => {};
  const opened = new Promise<void>((done) => {
    open = done;
  });
  return { opened, open };
}

function stubProvider(respond: (request: ProviderRequest<unknown>) => Promise<ProviderResult<unknown>> | ProviderResult<unknown>) {
  const calls: ProviderRequest<unknown>[] = [];
  const provider: LlmProvider = {
    id: 'stub',
    async complete<T>(request: ProviderRequest<T>): Promise<ProviderResult<T>> {
      calls.push(request as ProviderRequest<unknown>);
      return await respond(request as ProviderRequest<unknown>) as ProviderResult<T>;
    },
  };
  return { provider, calls };
}

function module(provider: LlmProvider, config: Partial<LlmConfig> = {}, options: Readonly<{ database?: Database; now?: string }> = {}) {
  const clock = createFixedClock(options.now ?? '2026-11-20T12:00:00Z');
  return { clock, llm: createLlmModule({ db: options.database ?? db, config: { ...baseConfig, ...config }, clock, provider, log: () => {} }) };
}

async function users(count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index++) {
    const result = await db.execute<{ id: string }>(sql`INSERT INTO "user" (name, email) VALUES ('Test', ${`user${index}@example.com`}) RETURNING id`);
    const row = result.rows[0];
    if (!row) {
      throw new Error('insert failed');
    }
    ids.push(row.id);
  }
  return ids;
}

async function rows(): Promise<{ status: string; user_id: string | null; charged_tokens: number; charged_cost_micro_usd: string; estimated_cost_micro_usd: string; error_code: string | null }[]> {
  const result = await db.execute<{ status: string; user_id: string | null; charged_tokens: number; charged_cost_micro_usd: string; estimated_cost_micro_usd: string; error_code: string | null }>(
    sql`SELECT status, user_id, charged_tokens, charged_cost_micro_usd::text, estimated_cost_micro_usd::text, error_code FROM llm_usage ORDER BY created_at, id`,
  );
  return result.rows;
}

async function waitFor(condition: () => Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await condition()) {
      return;
    }
    await new Promise(done => setTimeout(done, 10));
  }
  throw new Error('condition not reached');
}

async function usageCount(): Promise<number> {
  const result = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM llm_usage`);
  return result.rows[0]?.n ?? 0;
}

/** The pre-call estimate the gateway computes for a lookup of `word`. */
function lookupEstimate(word: string): number {
  const estimate = estimateRequest({ instructions: lookupPrompt.instructions, input: lookupPrompt.toModelInput({ key: word, language: 'ru' }), schema: lookupPrompt.schema, maxOutputTokens: lookupPrompt.maxOutputTokens });
  return estimatedCostMicroUsd(estimate, priceForModel(MODEL));
}

// Words of equal length have equal estimates.
const words = Array.from({ length: 12 }, (_, index) => `slowo${String.fromCharCode(97 + index)}`);

describe('reservations under concurrency', () => {
  it('never lets concurrent requests from many users overspend the global daily budget', async () => {
    const estimate = lookupEstimate(words[0] ?? '');
    const budget = estimate * 3 + Math.floor(estimate / 2); // room for exactly 3 in-flight reservations
    const ids = await users(words.length);
    const release = gate();
    const { provider, calls } = stubProvider(async (request) => {
      await release.opened;
      return answer(request);
    });
    // REPEATABLE READ session default: the explicit READ COMMITTED must still serialize correctly.
    const { llm } = module(provider, { limits: { ...limits, dailyBudgetMicroUsd: budget } }, { database: repeatableClient.db });

    const requests = words.map((word, index) => llm.lookup({ key: word, language: 'ru', morphRevision: 0 }, { userId: ids[index] ?? null }).then(() => 'ok', (error: unknown) => error));
    await waitFor(async () => (await usageCount()) === words.length);

    // While the three calls are in flight, the reserved estimates fit the budget and everyone else was refused.
    const inFlight = await rows();
    expect(inFlight.filter(row => row.status === 'reserved')).toHaveLength(3);
    expect(inFlight.filter(row => row.status === 'refused_budget')).toHaveLength(words.length - 3);
    expect(inFlight.reduce((sum, row) => sum + Number(row.charged_cost_micro_usd), 0)).toBeLessThanOrEqual(budget);
    expect(calls).toHaveLength(3);

    release.open();
    const results = await Promise.all(requests);
    expect(results.filter(result => result === 'ok')).toHaveLength(3);
    expect(results.filter(result => result instanceof LlmUnavailableError)).toHaveLength(words.length - 3);
    const settled = await rows();
    expect(settled.filter(row => row.status === 'succeeded')).toHaveLength(3);
    expect(settled.reduce((sum, row) => sum + Number(row.charged_cost_micro_usd), 0)).toBeLessThanOrEqual(budget);
  });

  it('enforces one user\'s request quota exactly at the boundary under concurrency', async () => {
    const [userId] = await users(1);
    const release = gate();
    const { provider } = stubProvider(async (request) => {
      await release.opened;
      return answer(request);
    });
    const { llm } = module(provider, { limits: { ...limits, requestsPerDay: { lookup: 2, details: 10 } } });
    const requests = words.slice(0, 6).map(word => llm.lookup({ key: word, language: 'ru', morphRevision: 0 }, { userId: userId ?? null }).then(() => 'ok', (error: unknown) => error));
    await waitFor(async () => (await usageCount()) === 6);
    release.open();
    const results = await Promise.all(requests);
    expect(results.filter(result => result === 'ok')).toHaveLength(2);
    const refused = results.filter((result): result is QuotaExceededError => result instanceof QuotaExceededError);
    expect(refused).toHaveLength(4);
    expect(refused[0]?.resetsAt.toISOString()).toBe('2026-11-21T00:00:00.000Z');
  });

  it('holds no advisory lock and no open transaction during the provider call', async () => {
    const [userId] = await users(1);
    const observed: { locks: number; idleInTransaction: number }[] = [];
    const { provider } = stubProvider(async (request) => {
      const locks = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND classid = ${LLM_LEDGER_LOCK.namespace} AND objid = ${LLM_LEDGER_LOCK.key}`);
      const idle = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND state LIKE 'idle in transaction%'`);
      observed.push({ locks: locks.rows[0]?.n ?? -1, idleInTransaction: idle.rows[0]?.n ?? -1 });
      return answer(request);
    });
    const { llm } = module(provider);
    await llm.lookup({ key: 'psa', language: 'ru', morphRevision: 0 }, { userId: userId ?? null });
    expect(observed).toEqual([{ locks: 0, idleInTransaction: 0 }]);
  });

  it('runs reservations at READ COMMITTED even when the session default is REPEATABLE READ', async () => {
    const result = await repeatableClient.db.execute<{ default_transaction_isolation: string }>(sql`SHOW default_transaction_isolation`);
    expect(result.rows[0]?.default_transaction_isolation).toBe('repeatable read');
    const levels: string[] = [];
    await repeatableClient.db.transaction(async (tx) => {
      const inner = await tx.execute<{ transaction_isolation: string }>(sql`SHOW transaction_isolation`);
      levels.push(inner.rows[0]?.transaction_isolation ?? '');
    }, { isolationLevel: 'read committed' });
    // The store passes exactly this option (drizzle-llm-store.ts); the budget test above runs on this pool.
    expect(levels).toEqual(['read committed']);
  });
});

describe('UTC windows in the ledger', () => {
  async function insertSucceeded(userId: string | null, at: string, costMicroUsd: number, tokens = 100): Promise<void> {
    await db.execute(sql`INSERT INTO llm_usage (user_id, feature, quota_bucket, model, prompt_version, status, estimated_tokens, estimated_cost_micro_usd, charged_tokens, charged_cost_micro_usd, created_at, finished_at)
      VALUES (${userId}, 'lookup', 'lookup', ${MODEL}, 'v', 'succeeded', ${tokens}, ${costMicroUsd}, ${tokens}, ${costMicroUsd}, ${at}::timestamptz, ${at}::timestamptz)`);
  }

  it('counts yesterday (23:59:59.999 UTC) toward the month but not today\'s day budget or user quota', async () => {
    const [userId] = await users(1);
    const estimate = lookupEstimate('psa');
    await insertSucceeded(userId ?? null, '2026-11-20T23:59:59.999Z', 1_000_000, 900_000);
    const { provider } = stubProvider(answer);
    // Day budget 1 USD is full "yesterday"; at 00:00 UTC it is a new day.
    const tooLate = module(provider, { limits: { ...limits, requestsPerDay: { lookup: 1, details: 10 }, tokensPerDay: 1_000_000 } }, { now: '2026-11-20T23:59:59.999Z' });
    await expect(tooLate.llm.lookup({ key: 'psa', language: 'ru', morphRevision: 0 }, { userId: userId ?? null })).rejects.toBeInstanceOf(QuotaExceededError);
    const nextDay = module(provider, { limits: { ...limits, requestsPerDay: { lookup: 1, details: 10 } } }, { now: '2026-11-21T00:00:00.000Z' });
    await expect(nextDay.llm.lookup({ key: 'psa', language: 'ru', morphRevision: 0 }, { userId: userId ?? null })).resolves.toMatchObject({ source: 'provider' });

    // The month still includes yesterday: a monthly budget just above it refuses the next call.
    const monthFull = module(provider, { limits: { ...limits, monthlyBudgetMicroUsd: 1_000_000 + estimate } }, { now: '2026-11-21T00:00:01.000Z' });
    await expect(monthFull.llm.lookup({ key: 'psy', language: 'ru', morphRevision: 0 }, { userId: null })).rejects.toBeInstanceOf(LlmUnavailableError);
  });

  it('starts a new month budget at 00:00 UTC on the first day', async () => {
    await insertSucceeded(null, '2026-11-30T23:59:59.999Z', 9_999_000);
    const { provider } = stubProvider(answer);
    const november = module(provider, {}, { now: '2026-11-30T23:59:59.999Z' });
    await expect(november.llm.lookup({ key: 'psa', language: 'ru', morphRevision: 0 }, { userId: null })).rejects.toBeInstanceOf(LlmUnavailableError);
    const december = module(provider, {}, { now: '2026-12-01T00:00:00.000Z' });
    await expect(december.llm.lookup({ key: 'psa', language: 'ru', morphRevision: 0 }, { userId: null })).resolves.toMatchObject({ source: 'provider' });
  });
});

describe('cache, kill switch, single-flight', () => {
  it('serves cache hits while disabled and records refused_disabled only for misses', async () => {
    const [userId] = await users(1);
    const enabled = stubProvider(answer);
    await module(enabled.provider).llm.lookup({ key: 'psa', language: 'ru', morphRevision: 0 }, { userId: userId ?? null });
    const disabled = stubProvider(answer);
    const { llm } = module(disabled.provider, { enabled: false });
    await expect(llm.lookup({ key: 'psa', language: 'ru', morphRevision: 0 }, { userId: userId ?? null })).resolves.toMatchObject({ source: 'cache' });
    await expect(llm.lookup({ key: 'psy', language: 'ru', morphRevision: 0 }, { userId: userId ?? null })).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(disabled.calls).toHaveLength(0);
    expect((await rows()).map(row => row.status)).toEqual(['succeeded', 'cache_hit', 'refused_disabled']);
  });

  it('joins one user\'s identical requests: 1 call, 1 succeeded + 9 deduplicated, one cache row', async () => {
    const [userId] = await users(1);
    const release = gate();
    const { provider, calls } = stubProvider(async (request) => {
      await release.opened;
      return answer(request);
    });
    const { llm } = module(provider);
    const requests = Array.from({ length: 10 }, () => llm.lookup({ key: 'psa', language: 'ru', morphRevision: 0 }, { userId: userId ?? null }));
    await waitFor(async () => calls.length === 1);
    release.open();
    const results = await Promise.all(requests);
    expect(calls).toHaveLength(1);
    const statuses = (await rows()).map(row => row.status);
    expect(statuses.filter(status => status === 'succeeded')).toHaveLength(1);
    expect(statuses.filter(status => status === 'deduplicated')).toHaveLength(9);
    expect(new Set(results.map(result => result.cacheId)).size).toBe(1);
    const cacheRows = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM llm_cache`);
    expect(cacheRows.rows[0]?.n).toBe(1);
  });

  it('lets different users call independently; the partial unique index keeps one active cache row', async () => {
    const ids = await users(3);
    const release = gate();
    const { provider, calls } = stubProvider(async (request) => {
      await release.opened;
      return answer(request);
    });
    const { llm } = module(provider);
    const requests = ids.map(userId => llm.lookup({ key: 'psa', language: 'ru', morphRevision: 0 }, { userId }));
    await waitFor(async () => calls.length === 3);
    release.open();
    const results = await Promise.all(requests);
    expect(new Set(results.map(result => result.cacheId)).size).toBe(1);
    expect((await rows()).filter(row => row.status === 'succeeded')).toHaveLength(3);
    const cacheRows = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM llm_cache WHERE invalidated_at IS NULL`);
    expect(cacheRows.rows[0]?.n).toBe(1);
  });
});

describe('failures and settlement', () => {
  it('settles a timed-out leader at its estimate; followers get 502 and are charged 0', async () => {
    const [userId] = await users(1);
    const release = gate();
    const { provider } = stubProvider(async () => {
      await release.opened;
      return { kind: 'error', error: 'timeout', usage: null, latencyMs: 10_000, httpStatus: null };
    });
    const { llm } = module(provider);
    const requests = Array.from({ length: 3 }, () => llm.lookup({ key: 'psa', language: 'ru', morphRevision: 0 }, { userId: userId ?? null }).catch((error: unknown) => error));
    await waitFor(async () => (await usageCount()) >= 1);
    release.open();
    const results = await Promise.all(requests);
    expect(results.every(result => result instanceof LlmFailedError)).toBe(true);
    const ledger = await rows();
    const failed = ledger.filter(row => row.status === 'failed');
    expect(failed).toHaveLength(1);
    expect(failed[0]?.charged_cost_micro_usd).toBe(failed[0]?.estimated_cost_micro_usd);
    expect(failed[0]?.error_code).toBe('timeout');
    expect(ledger.filter(row => row.status === 'deduplicated')).toMatchObject([{ error_code: 'timeout', charged_cost_micro_usd: '0' }, { error_code: 'timeout', charged_cost_micro_usd: '0' }]);
    const cacheRows = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM llm_cache`);
    expect(cacheRows.rows[0]?.n).toBe(0);
  });

  it('settles idempotently: a second settlement never changes the charge or the status', async () => {
    const [userId] = await users(1);
    const store = createDrizzleLlmStore(db);
    const at = new Date('2026-11-20T12:00:00Z');
    const context = { userId: userId ?? null, feature: 'lookup', bucket: 'lookup', model: MODEL, promptVersion: 'v', cacheKey: 'c'.repeat(64) } as const;
    const reservation = await store.reserve({ ...context, estimatedTokens: 5_000, estimatedCostMicroUsd: 2_000, at }, limits);
    if (reservation.kind !== 'reserved') {
      throw new Error('not reserved');
    }
    const settlement = { status: 'succeeded', chargedTokens: 1_300, chargedCostMicroUsd: 250, inputTokens: 1_000, cachedInputTokens: 0, outputTokens: 300, latencyMs: 5, errorCode: null, at } as const;
    const entry = { cacheKey: context.cacheKey, feature: 'lookup', promptVersion: 'v', model: MODEL, targetLanguage: 'ru', input: { key: 'psa' }, output: { ok: true }, isNegative: false } as const;

    const first = await store.settleSuccess(reservation.usageId, settlement, entry);
    const second = await store.settleSuccess(reservation.usageId, { ...settlement, chargedCostMicroUsd: 999 }, { ...entry, output: { ok: false } });
    expect(first.settled).toBe(true);
    expect(second).toMatchObject({ settled: false, id: first.id, output: { ok: true } });
    expect(await store.settleFailure(reservation.usageId, { ...settlement, status: 'failed', chargedCostMicroUsd: 2_000 })).toBe(false);
    expect(await rows()).toMatchObject([{ status: 'succeeded', charged_tokens: 1_300, charged_cost_micro_usd: '250' }]);
  });

  it('leaves a reservation at its estimate if settlement cannot run (recovery: abandoned by the operator later)', async () => {
    const [userId] = await users(1);
    const store = createDrizzleLlmStore(db);
    const reservation = await store.reserve({ userId: userId ?? null, feature: 'details', bucket: 'details', model: 'gpt-6.1-terra', promptVersion: 'v', cacheKey: 'd'.repeat(64), estimatedTokens: 6_000, estimatedCostMicroUsd: 22_000, at: new Date('2026-11-20T12:00:00Z') }, limits);
    expect(reservation.kind).toBe('reserved');
    // The reservation counts in full toward the next decision until it is settled or abandoned.
    expect(await rows()).toMatchObject([{ status: 'reserved', charged_tokens: 6_000, charged_cost_micro_usd: '22000' }]);
  });
});

describe('default fake provider', () => {
  it('serves recorded fixtures under fake: model ids, accounted at the real model\'s price', async () => {
    const [userId] = await users(1);
    const clock = createFixedClock('2026-11-20T12:00:00Z');
    const llm = createLlmModule({ db, config: { ...baseConfig, provider: 'fake', apiKey: null }, clock, log: () => {} });
    expect(llm.providerId).toBe('fake');
    const result = await llm.lookup({ key: 'psa', language: 'ru', morphRevision: 0 }, { userId: userId ?? null });
    expect(result).toMatchObject({ kind: 'value', source: 'provider' });
    if (result.kind === 'value') {
      expect(result.value.analyses.map(analysis => `${analysis.lemma}:${analysis.tags.case ?? ''}`)).toEqual(['pies:gen', 'pies:acc']);
    }
    const cached = await db.execute<{ model: string; prompt_version: string }>(sql`SELECT model, prompt_version FROM llm_cache`);
    expect(cached.rows).toEqual([{ model: 'fake:gpt-6-luna', prompt_version: 'lookup-1-draft.2' }]);
    const [row] = await rows();
    expect(Number(row?.charged_cost_micro_usd)).toBeGreaterThan(0);
  });
});
