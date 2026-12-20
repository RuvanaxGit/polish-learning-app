import { describe, expect, it } from 'vitest';
import { createFixedClock } from '../../../../../tests/support/fixed-clock';
import type { LlmConfig } from '../../../config';
import type { Database } from '../../../db/client';
import { LlmFailedError, LlmUnavailableError, QuotaExceededError } from '../../../shared/errors';
import { createLlmModule } from '../create-llm-module';
import { decideReservation, usageWindows } from '../domain/quota';
import { lookupFixtures } from '../fixtures/lookup.fixtures';
import type { CachedEntry, LlmProvider, LlmStore, LlmUsageStatus, ProviderRequest, ProviderResult } from './ports';

// Gateway orchestration with an in-memory store and a scriptable provider.
// The PostgreSQL store (locks, isolation, constraints) is covered by
// tests/integration/llm-gateway.test.ts.

type UsageRow = {
  id: string;
  userId: string | null;
  bucket: 'lookup' | 'details';
  status: LlmUsageStatus;
  estimatedTokens: number;
  estimatedCost: number;
  chargedTokens: number;
  chargedCost: number;
  errorCode: string | null;
  createdAt: Date;
};

function memoryStore() {
  const usage: UsageRow[] = [];
  const cache: { id: string; key: string; output: unknown; isNegative: boolean; invalidated: boolean }[] = [];
  let failSettlement = false;
  const counted = new Set<LlmUsageStatus>(['reserved', 'succeeded', 'failed', 'abandoned']);

  const store: LlmStore = {
    async findActiveCache(key) {
      const row = cache.find(entry => entry.key === key && !entry.invalidated);
      return row ? { id: row.id, output: row.output, isNegative: row.isNegative } : null;
    },
    async recordEvent(event) {
      usage.push({ id: `u${usage.length}`, userId: event.userId, bucket: event.bucket, status: event.status, estimatedTokens: 0, estimatedCost: 0, chargedTokens: 0, chargedCost: 0, errorCode: event.errorCode, createdAt: event.at });
    },
    async reserve(input, limits) {
      const windows = usageWindows(input.at);
      const inDay = (row: UsageRow) => row.createdAt >= windows.dayStart && row.createdAt < windows.dayEnd;
      const decision = decideReservation(input, {
        bucketRequests: usage.filter(row => row.userId === input.userId && row.bucket === input.bucket && counted.has(row.status) && inDay(row)).length,
        userTokens: usage.filter(row => row.userId === input.userId && inDay(row)).reduce((sum, row) => sum + row.chargedTokens, 0),
        dayCostMicroUsd: usage.filter(inDay).reduce((sum, row) => sum + row.chargedCost, 0),
        monthCostMicroUsd: usage.reduce((sum, row) => sum + row.chargedCost, 0),
      }, limits, windows);
      const id = `u${usage.length}`;
      const row: UsageRow = { id, userId: input.userId, bucket: input.bucket, status: 'reserved', estimatedTokens: input.estimatedTokens, estimatedCost: input.estimatedCostMicroUsd, chargedTokens: input.estimatedTokens, chargedCost: input.estimatedCostMicroUsd, errorCode: null, createdAt: input.at };
      if (decision.kind === 'reserve') {
        usage.push(row);
        return { kind: 'reserved', usageId: id };
      }
      usage.push({ ...row, status: decision.kind === 'refuse_quota' ? 'refused_quota' : 'refused_budget', chargedTokens: 0, chargedCost: 0 });
      return decision.kind === 'refuse_quota' ? { kind: 'refused_quota', resetsAt: decision.resetsAt } : { kind: 'refused_budget' };
    },
    async settleSuccess(usageId, settlement, entry) {
      if (failSettlement) {
        throw new Error('database down');
      }
      if (!cache.some(row => row.key === entry.cacheKey && !row.invalidated)) {
        cache.push({ id: `c${cache.length}`, key: entry.cacheKey, output: structuredClone(entry.output), isNegative: entry.isNegative, invalidated: false });
      }
      const stored = cache.find(row => row.key === entry.cacheKey && !row.invalidated) as (typeof cache)[number];
      const settled = await store.settleFailure(usageId, settlement);
      return { id: stored.id, output: stored.output, isNegative: stored.isNegative, settled } satisfies CachedEntry & { settled: boolean };
    },
    async cacheEntryExists(id) {
      return cache.some(row => row.id === id && !row.invalidated);
    },
    async readUsage(userId, windows) {
      const inDay = (row: UsageRow) => row.createdAt >= windows.dayStart && row.createdAt < windows.dayEnd;
      const requests = (bucket: UsageRow['bucket']) => usage.filter(row => row.userId === userId && row.bucket === bucket && counted.has(row.status) && inDay(row)).length;
      return {
        requests: { lookup: requests('lookup'), details: requests('details') },
        userTokens: usage.filter(row => row.userId === userId && inDay(row)).reduce((sum, row) => sum + row.chargedTokens, 0),
        dayCostMicroUsd: usage.filter(inDay).reduce((sum, row) => sum + row.chargedCost, 0),
        monthCostMicroUsd: usage.reduce((sum, row) => sum + row.chargedCost, 0),
      };
    },
    async settleFailure(usageId, settlement) {
      const row = usage.find(candidate => candidate.id === usageId);
      if (!row || (row.status !== 'reserved' && row.status !== 'abandoned')) {
        return false;
      }
      Object.assign(row, { status: settlement.status, chargedTokens: settlement.chargedTokens, chargedCost: settlement.chargedCostMicroUsd, errorCode: settlement.errorCode });
      return true;
    },
  };
  return { store, usage, cache, failSettlementNext: () => (failSettlement = true) };
}

type Respond = (request: ProviderRequest<unknown>) => ProviderResult<unknown> | Promise<ProviderResult<unknown>>;

function stubProvider(respond: Respond) {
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

const psaFixture = lookupFixtures.find(fixture => fixture.id === 'noun-psa');
if (!psaFixture) {
  throw new Error('fixture missing');
}
const usage = { inputTokens: 1_039, cachedInputTokens: 0, cacheWrite30mTokens: 0, cacheWrite12hTokens: 0, outputTokens: 316, reasoningTokens: 144 };
const okPsa: ProviderResult<unknown> = { kind: 'ok', output: psaFixture.output, usage, latencyMs: 3_100 };
const psa = { key: 'psa', language: 'ru', morphRevision: 0 } as const;
/** psa gets its recorded analysis; any other word a valid "not Polish" answer. */
const byWord: Respond = request => (request.input.includes('"psa"') ? okPsa : { kind: 'ok', output: { isPolish: false, suggestion: null, analyses: [] }, usage, latencyMs: 5 });

const baseConfig: LlmConfig = {
  provider: 'openai',
  apiKey: 'unused-in-tests',
  models: { fast: 'gpt-6-luna', detail: 'gpt-6.1-terra' },
  enabled: true,
  limits: { requestsPerDay: { lookup: 30, details: 10 }, tokensPerDay: 50_000, dailyBudgetMicroUsd: 1_000_000, monthlyBudgetMicroUsd: 10_000_000 },
};

function setup(respond: Respond, config: Partial<LlmConfig> = {}, memory = memoryStore()) {
  const stub = stubProvider(respond);
  const logs: string[] = [];
  const clock = createFixedClock('2026-11-20T12:00:00Z');
  const llm = createLlmModule({ db: {} as Database, config: { ...baseConfig, ...config }, clock, provider: stub.provider, store: memory.store, log: message => logs.push(message) });
  return { llm, ...memory, calls: stub.calls, logs, clock };
}

const statuses = (rows: readonly UsageRow[]) => rows.map(row => row.status);

describe('gateway: cache, kill switch, accounting', () => {
  it('calls the provider on a miss, settles at actual cost, caches, and serves the cache next time', async () => {
    const { llm, calls, usage: rows, cache } = setup(() => okPsa);
    const first = await llm.lookup(psa, { userId: 'user-1' });
    expect(first).toMatchObject({ kind: 'value', source: 'provider', negative: false });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ model: 'gpt-6-luna', schemaName: 'polish_lookup', timeoutMs: 10_000, maxOutputTokens: expect.any(Number) });
    expect(rows[0]).toMatchObject({ status: 'succeeded', chargedTokens: 1_355, chargedCost: 262 });

    const second = await llm.lookup(psa, { userId: 'user-2' });
    expect(second).toMatchObject({ kind: 'value', source: 'cache' });
    expect(calls).toHaveLength(1);
    expect(rows[1]).toMatchObject({ status: 'cache_hit', chargedTokens: 0, chargedCost: 0, userId: 'user-2' });
    expect(cache).toHaveLength(1);
    // The cached value is the refined output, with canonical tags (D-41).
    if (second.kind === 'value') {
      expect(second.value.analyses[0]?.tags.gender).toBe('m2');
    }
  });

  it('serves cached content while disabled and refuses only uncached work (N-5)', async () => {
    const enabled = setup(byWord);
    await enabled.llm.lookup(psa, { userId: 'user-1' });
    // The same store behind a gateway with the kill switch off.
    const disabled = setup(() => okPsa, { enabled: false }, { store: enabled.store, usage: enabled.usage, cache: enabled.cache, failSettlementNext: enabled.failSettlementNext });
    await expect(disabled.llm.lookup(psa, { userId: 'user-1' })).resolves.toMatchObject({ source: 'cache' });
    await expect(disabled.llm.lookup({ key: 'psy', language: 'ru', morphRevision: 0 }, { userId: 'user-1' })).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(statuses(enabled.usage)).toEqual(['succeeded', 'cache_hit', 'refused_disabled']);
    expect(disabled.calls).toHaveLength(0);
  });

  it('caches a valid "no result" as negative and a model refusal as a negative refusal', async () => {
    const negative = setup(() => ({ kind: 'ok', output: { isPolish: false, suggestion: null, analyses: [] }, usage, latencyMs: 5 }));
    await expect(negative.llm.lookup({ key: 'hund', language: 'ru', morphRevision: 0 }, { userId: 'u' })).resolves.toMatchObject({ kind: 'value', negative: true });
    expect(negative.cache[0]?.isNegative).toBe(true);

    const refusal = setup(() => ({ kind: 'refusal', usage, latencyMs: 5 }));
    await expect(refusal.llm.lookup(psa, { userId: 'u' })).resolves.toMatchObject({ kind: 'refusal', source: 'provider' });
    await expect(refusal.llm.lookup(psa, { userId: 'u' })).resolves.toMatchObject({ kind: 'refusal', source: 'cache' });
    expect(refusal.usage[0]).toMatchObject({ status: 'succeeded', chargedTokens: 1_355 });
    expect(refusal.calls).toHaveLength(1);
  });

  it('never serves a corrupt cached value', async () => {
    const { llm, cache, logs } = setup(() => okPsa);
    await llm.lookup(psa, { userId: 'u' });
    (cache[0] as { output: unknown }).output = { unexpected: true };
    await expect(llm.lookup(psa, { userId: 'u' })).rejects.toBeInstanceOf(LlmFailedError);
    expect(logs.some(line => line.includes('cached output failed validation'))).toBe(true);
  });
});

describe('gateway: quotas and budgets', () => {
  it('refuses the user quota with the reset instant and without calling the provider', async () => {
    const { llm, calls, usage: rows } = setup(byWord, { limits: { ...baseConfig.limits, requestsPerDay: { lookup: 1, details: 10 } } });
    await llm.lookup(psa, { userId: 'user-1' });
    const refused = llm.lookup({ key: 'psy', language: 'ru', morphRevision: 0 }, { userId: 'user-1' });
    await expect(refused).rejects.toBeInstanceOf(QuotaExceededError);
    await expect(refused).rejects.toMatchObject({ bucket: 'lookup', resetsAt: new Date('2026-11-21T00:00:00Z') });
    expect(calls).toHaveLength(1);
    expect(rows[1]).toMatchObject({ status: 'refused_quota', chargedTokens: 0, chargedCost: 0 });
    // Another user is unaffected; a cache hit is never refused by quota.
    await expect(llm.lookup({ key: 'psy', language: 'ru', morphRevision: 0 }, { userId: 'user-2' })).resolves.toMatchObject({ source: 'provider' });
    await expect(llm.lookup(psa, { userId: 'user-1' })).resolves.toMatchObject({ source: 'cache' });
  });

  it('refuses when the global budget would be exceeded, as unavailable (503), not as a quota', async () => {
    const { llm, calls } = setup(() => okPsa, { limits: { ...baseConfig.limits, dailyBudgetMicroUsd: 100 } });
    await expect(llm.lookup(psa, { userId: 'user-1' })).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(calls).toHaveLength(0);
  });

  it('counts the next request against the new UTC day', async () => {
    const { llm, clock } = setup(byWord, { limits: { ...baseConfig.limits, requestsPerDay: { lookup: 1, details: 10 } } });
    clock.set('2026-11-20T23:59:59.999Z');
    await llm.lookup(psa, { userId: 'user-1' });
    await expect(llm.lookup({ key: 'psy', language: 'ru', morphRevision: 0 }, { userId: 'user-1' })).rejects.toBeInstanceOf(QuotaExceededError);
    clock.set('2026-11-21T00:00:00.000Z');
    await expect(llm.lookup({ key: 'psy', language: 'ru', morphRevision: 0 }, { userId: 'user-1' })).resolves.toMatchObject({ source: 'provider' });
  });
});

describe('gateway: failures and settlement', () => {
  it('charges a timeout at the estimate, caches nothing, and returns 502 without details', async () => {
    const { llm, usage: rows, cache } = setup(() => ({ kind: 'error', error: 'timeout', usage: null, latencyMs: 10_000, httpStatus: null }));
    const call = llm.lookup(psa, { userId: 'u' });
    await expect(call).rejects.toBeInstanceOf(LlmFailedError);
    await expect(call).rejects.toMatchObject({ kind: 'timeout' });
    expect(rows[0]).toMatchObject({ status: 'failed', errorCode: 'timeout' });
    expect(rows[0]?.chargedTokens).toBe(rows[0]?.estimatedTokens);
    expect(rows[0]?.chargedCost).toBe(rows[0]?.estimatedCost);
    expect(cache).toHaveLength(0);
  });

  it('charges content rejected by refine at actual cost, labelled by category', async () => {
    const incomplete = setup(() => ({
      kind: 'ok',
      output: { meanings: [{ translation: 'идти', examples: [], explanation: null, register: null }], nonPast: { sg1: 'idę', sg2: null, sg3: null, pl1: null, pl2: null, pl3: null }, past: { sg1m: null, sg1f: null, sg2m: null, sg2f: null, sg3m: 'szedł', sg3f: null, sg3n: null, pl1vir: null, pl1nonvir: null, pl2vir: null, pl2nonvir: null, pl3vir: null, pl3nonvir: null }, imperative: { sg2: null, pl1: null, pl2: null }, aspectPartner: null, notes: null },
      usage,
      latencyMs: 5,
    }));
    await expect(incomplete.llm.details({ lemma: 'iść', pos: 'verb', discriminator: 'impf', language: 'ru' }, { userId: 'u' })).rejects.toMatchObject({ kind: 'content_incomplete' });
    expect(incomplete.usage[0]).toMatchObject({ status: 'failed', bucket: 'details', errorCode: 'content_incomplete', chargedTokens: 1_355 });
    expect(incomplete.calls[0]).toMatchObject({ model: 'gpt-6.1-terra', schemaName: 'polish_details_verb', timeoutMs: 30_000, maxOutputTokens: 4000 });
    expect(incomplete.cache).toHaveLength(0);

    const invalid = setup(() => ({ kind: 'ok', output: { analyses: 'nope' }, usage, latencyMs: 5 }));
    await expect(invalid.llm.lookup(psa, { userId: 'u' })).rejects.toMatchObject({ kind: 'invalid_output' });
  });

  it('charges 0 for account errors and raises an operator alert', async () => {
    const { llm, usage: rows, logs } = setup(() => ({ kind: 'error', error: 'insufficient_quota', usage: null, latencyMs: 5, httpStatus: 429 }));
    await expect(llm.lookup(psa, { userId: 'u' })).rejects.toBeInstanceOf(LlmFailedError);
    expect(rows[0]).toMatchObject({ status: 'failed', chargedTokens: 0, chargedCost: 0, errorCode: 'insufficient_quota' });
    expect(logs).toContain('[llm] OPERATOR ALERT: provider insufficient_quota (gpt-6-luna)');
  });

  it('treats a throwing provider as an unknown failure charged at the estimate', async () => {
    const { llm, usage: rows } = setup(() => {
      throw new TypeError('bug');
    });
    await expect(llm.lookup(psa, { userId: 'u' })).rejects.toMatchObject({ kind: 'unknown' });
    expect(rows[0]?.chargedCost).toBe(rows[0]?.estimatedCost);
  });

  it('leaves the reservation at its estimate when settlement fails, and answers 502', async () => {
    const { llm, usage: rows, failSettlementNext } = setup(() => okPsa);
    failSettlementNext();
    await expect(llm.lookup(psa, { userId: 'u' })).rejects.toMatchObject({ kind: 'internal' });
    expect(rows[0]).toMatchObject({ status: 'reserved' });
    expect(rows[0]?.chargedCost).toBe(rows[0]?.estimatedCost);
  });

  it('settles only once: a second settlement of the same reservation changes nothing', async () => {
    const { store, usage: rows } = memoryStore();
    const reservation = await store.reserve({ userId: 'u', feature: 'lookup', bucket: 'lookup', model: 'm', promptVersion: 'v', cacheKey: 'k', estimatedTokens: 100, estimatedCostMicroUsd: 50, at: new Date('2026-11-20T12:00:00Z') }, baseConfig.limits);
    if (reservation.kind !== 'reserved') {
      throw new Error('not reserved');
    }
    const settlement = { status: 'succeeded', chargedTokens: 10, chargedCostMicroUsd: 5, inputTokens: 5, cachedInputTokens: 0, outputTokens: 5, latencyMs: 1, errorCode: null, at: new Date('2026-11-20T12:00:00Z') } as const;
    expect(await store.settleFailure(reservation.usageId, settlement)).toBe(true);
    expect(await store.settleFailure(reservation.usageId, { ...settlement, status: 'failed', chargedCostMicroUsd: 999 })).toBe(false);
    expect(rows[0]).toMatchObject({ status: 'succeeded', chargedCost: 5 });
  });
});

describe('gateway: per-user single-flight (P-11, R2-2)', () => {
  function gate() {
    let open: () => void = () => {};
    const opened = new Promise<void>((done) => {
      open = done;
    });
    return { opened, open };
  }

  it('joins concurrent identical requests of one user: 1 call, 1 succeeded + N deduplicated (charged 0)', async () => {
    const barrier = gate();
    const { llm, calls, usage: rows } = setup(async () => {
      await barrier.opened;
      return okPsa;
    });
    const requests = Array.from({ length: 20 }, () => llm.lookup(psa, { userId: 'user-1' }));
    await new Promise(done => setTimeout(done, 0));
    barrier.open();
    const results = await Promise.all(requests);
    expect(calls).toHaveLength(1);
    expect(statuses(rows).filter(status => status === 'succeeded')).toHaveLength(1);
    expect(statuses(rows).filter(status => status === 'deduplicated')).toHaveLength(19);
    expect(rows.filter(row => row.status === 'deduplicated').every(row => row.chargedCost === 0)).toBe(true);
    expect(new Set(results.map(result => result.kind === 'value' ? result.cacheId : '')).size).toBe(1);
    expect(results.filter(result => result.source === 'deduplicated')).toHaveLength(19);
  });

  it('does not join different users: each reserves and calls, one cache row', async () => {
    const barrier = gate();
    const { llm, calls, cache } = setup(async () => {
      await barrier.opened;
      return okPsa;
    });
    const requests = ['user-1', 'user-2', 'user-3'].map(userId => llm.lookup(psa, { userId }));
    await new Promise(done => setTimeout(done, 0));
    barrier.open();
    await Promise.all(requests);
    expect(calls).toHaveLength(3);
    expect(cache).toHaveLength(1);
  });

  it('followers of a failed leader get the same 502 and are charged 0, with no re-run', async () => {
    const barrier = gate();
    const { llm, calls, usage: rows } = setup(async () => {
      await barrier.opened;
      return { kind: 'error', error: 'timeout', usage: null, latencyMs: 10_000, httpStatus: null };
    });
    const requests = Array.from({ length: 4 }, () => llm.lookup(psa, { userId: 'user-1' }).catch((error: unknown) => error));
    await new Promise(done => setTimeout(done, 0));
    barrier.open();
    const errors = await Promise.all(requests);
    expect(errors.every(error => error instanceof LlmFailedError)).toBe(true);
    expect(calls).toHaveLength(1);
    expect(rows.filter(row => row.status === 'failed')).toHaveLength(1);
    expect(rows.filter(row => row.status === 'deduplicated')).toMatchObject(Array.from({ length: 3 }, () => ({ errorCode: 'timeout', chargedCost: 0 })));
  });

  it('followers of a quota-refused leader inherit the refusal (same user, same decision)', async () => {
    const { llm, usage: rows } = setup(() => okPsa, { limits: { ...baseConfig.limits, requestsPerDay: { lookup: 0, details: 10 } } });
    const results = await Promise.all(Array.from({ length: 3 }, () => llm.lookup(psa, { userId: 'user-1' }).catch((error: unknown) => error)));
    expect(results.every(error => error instanceof QuotaExceededError)).toBe(true);
    expect(statuses(rows)).toEqual(['refused_quota', 'refused_quota', 'refused_quota']);
  });
});
