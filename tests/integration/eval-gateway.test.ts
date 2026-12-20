import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabaseClient } from '../../server/core/db/client';
import { createDrizzleLlmStore, createFakeProvider } from '../../server/core/modules/llm/index';
import type { LlmProvider, ProviderRequest, ProviderResult } from '../../server/core/modules/llm/index';
import { createEvalGateway } from '../eval/gateway';
import { estimatePlanCostMicroUsd, runStage } from '../eval/run-stage';
import { planStage } from '../eval/stages';
import { createFixedClock } from '../support/fixed-clock';
import { resetDatabase } from '../support/reset-database';
import { requireTestDatabaseUrl } from '../support/test-database';

// The evaluation harness on the real ledger (step 3.10, D-50): every call is a
// gateway reservation + settlement in llm_usage as a system job, and the
// PostgreSQL store's own budget check (the stage cap) refuses before any
// provider call. Fake provider only: no network, no key.

const client = createDatabaseClient({ url: requireTestDatabaseUrl(), poolMax: 4 });
const db = client.db;
const NOW = '2026-11-21T12:00:00Z';
const config = { fastModels: ['gpt-6-luna'], detailModels: ['gpt-6.1-terra'], capMicroUsd: 250_000 };

afterAll(async () => {
  await client.close();
});

beforeEach(async () => {
  await resetDatabase(db);
});

function countingFake() {
  const fake = createFakeProvider();
  let calls = 0;
  const provider: LlmProvider = {
    id: 'counting-fake',
    async complete<T>(request: ProviderRequest<T>): Promise<ProviderResult<T>> {
      calls += 1;
      return fake.complete(request);
    },
  };
  return { provider, calls: () => calls };
}

describe('evaluation through the gateway (PostgreSQL ledger)', () => {
  it('records every call as a system-job reservation settled in llm_usage; the report spend equals the ledger', async () => {
    const gateway = createEvalGateway({ store: createDrizzleLlmStore(db), mode: { kind: 'fake' }, capMicroUsd: config.capMicroUsd, clock: createFixedClock(NOW) });
    const report = await runStage('smoke', config, { gateway });

    expect(report.records.map(record => record.status)).toEqual(['ok', 'ok', 'ok']);
    const rows = (await db.execute<{ user_id: string | null; status: string; model: string; feature: string; charged: string }>(sql`
      SELECT user_id, status, model, feature, charged_cost_micro_usd::text AS charged FROM llm_usage ORDER BY created_at, id`)).rows;
    expect(rows.map(row => [row.user_id, row.status, row.model, row.feature])).toEqual([
      [null, 'succeeded', 'fake:gpt-6-luna', 'lookup'],
      [null, 'succeeded', 'fake:gpt-6-luna', 'short_translation'],
      [null, 'succeeded', 'fake:gpt-6.1-terra', 'details'],
    ]);
    expect(rows.reduce((total, row) => total + Number(row.charged), 0)).toBe(report.spentMicroUsd);
    expect(report.records.map(record => record.chargedCostMicroUsd)).toEqual(rows.map(row => Number(row.charged)));
    expect((await db.execute(sql`SELECT 1 FROM llm_cache`)).rows).toHaveLength(3);
  });

  it('the gateway refuses (refused_budget) once the stage cap is spent, before any provider call', async () => {
    // Earlier system-job spend today leaves less than one call's estimate under the cap.
    await db.execute(sql`
      INSERT INTO llm_usage (user_id, feature, quota_bucket, model, prompt_version, status,
        estimated_tokens, estimated_cost_micro_usd, charged_tokens, charged_cost_micro_usd, created_at, finished_at)
      VALUES (NULL, 'lookup', 'lookup', 'gpt-6-luna', 'earlier-run', 'succeeded', 10, ${config.capMicroUsd - 1}, 10, ${config.capMicroUsd - 1}, ${new Date(NOW)}, ${new Date(NOW)})`);
    const { provider, calls } = countingFake();
    const gateway = createEvalGateway({ store: createDrizzleLlmStore(db), mode: { kind: 'stub', provider }, capMicroUsd: config.capMicroUsd, clock: createFixedClock(NOW) });
    // The harness's own guard alone would allow the run: it only sees this execution.
    expect(estimatePlanCostMicroUsd(planStage('smoke', config))).toBeLessThanOrEqual(config.capMicroUsd);

    const report = await runStage('smoke', config, { gateway });

    expect(calls()).toBe(0);
    expect(report.records[0]).toMatchObject({ status: 'refused', chargedCostMicroUsd: 0 });
    expect(report.stopReason).toBe('gateway_refused_budget');
    const statuses = (await db.execute<{ status: string; user_id: string | null }>(sql`SELECT status, user_id FROM llm_usage WHERE prompt_version <> 'earlier-run'`)).rows;
    expect(statuses).toEqual([{ status: 'refused_budget', user_id: null }]);
  });
});
