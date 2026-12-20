import type { LlmConfig } from '../../server/core/config';
import type { Database } from '../../server/core/db/client';
import { createLlmModule } from '../../server/core/modules/llm/index';
import type { LlmModule, LlmModuleDeps, LlmProvider } from '../../server/core/modules/llm/index';
import type { Clock } from '../../server/core/shared/clock';
import { systemClock } from '../../server/core/shared/clock';

// The evaluation's only way to reach a model (step 3.10, D-50): the production
// LLM gateway (cache → kill switch → single-flight → reservation → call →
// settlement), running as a system job (user_id NULL). The harness never holds
// a provider: `live` lets createLlmModule build the OpenAI adapter itself.

type LlmStore = NonNullable<LlmModuleDeps['store']>;
type Settlement = Parameters<LlmStore['settleFailure']>[1];

/** The gateway context of every evaluation call: a system job, never a user. */
export const SYSTEM_JOB = { userId: null } as const;

/**
 * - `live`: PAID OpenAI calls. Only tests/eval/live/run-live-stage.ts uses it,
 *   after the stage authorization check.
 * - `fake`: the default fake provider (recorded fixtures, `[fake]` placeholders).
 * - `stub`: a scripted provider, for offline tests of the harness itself.
 * Neither `fake` nor `stub` reads LLM_PROVIDER or OPENAI_API_KEY, so a
 * developer's .env can never turn an offline run into a paid one.
 */
export type EvalProviderMode
  = | Readonly<{ kind: 'live'; apiKey: string }>
    | Readonly<{ kind: 'fake' }>
    | Readonly<{ kind: 'stub'; provider: LlmProvider }>;

export type LedgerUsage = Readonly<{ inputTokens: number; cachedInputTokens: number; outputTokens: number }>;

/** What the gateway wrote to the ledger for one call (read from the store calls it made). */
export type LedgerObservation
  = | Readonly<{ kind: 'settled'; status: 'succeeded' | 'failed'; estimatedCostMicroUsd: number; chargedCostMicroUsd: number; usage: LedgerUsage; latencyMs: number | null; errorCode: string | null }>
    | Readonly<{ kind: 'unsettled'; estimatedCostMicroUsd: number }>
    | Readonly<{ kind: 'event'; status: 'cache_hit' | 'deduplicated' | 'refused_disabled' }>
    | Readonly<{ kind: 'refused'; status: 'refused_quota' | 'refused_budget' }>;

export type EvalGateway = Readonly<{
  providerKind: EvalProviderMode['kind'];
  /** One llm module per model; the model serves both tiers, so the call's feature picks the prompt. */
  forModel: (model: string) => LlmModule;
  /** Returns and clears what the gateway recorded since the last call (calls run one at a time). */
  takeObservation: () => LedgerObservation | null;
}>;

/** createLlmModule only touches `db` when no store is given; the store is always given here. */
const STORE_ONLY = {} as Database;

/**
 * Builds the evaluation gateway. `capMicroUsd` becomes the gateway's global
 * daily and monthly budget for this run (system jobs skip the per-user checks,
 * ARCHITECTURE 9.2.1), so the gateway refuses any reservation that would
 * exceed the cap, independently of the harness's own guard.
 */
export function createEvalGateway(options: Readonly<{ store: LlmStore; mode: EvalProviderMode; capMicroUsd: number; clock?: Clock }>): EvalGateway {
  let observation: LedgerObservation | null = null;
  let reservation: Readonly<{ usageId: string; estimatedCostMicroUsd: number }> | null = null;

  const settled = (estimated: number, settlement: Settlement): LedgerObservation => ({
    kind: 'settled',
    status: settlement.status,
    estimatedCostMicroUsd: estimated,
    chargedCostMicroUsd: settlement.chargedCostMicroUsd,
    usage: { inputTokens: settlement.inputTokens, cachedInputTokens: settlement.cachedInputTokens, outputTokens: settlement.outputTokens },
    latencyMs: settlement.latencyMs,
    errorCode: settlement.errorCode,
  });

  // Delegates every call to the real store (the ledger is written as usual) and remembers the outcome.
  const store: LlmStore = {
    findActiveCache: key => options.store.findActiveCache(key),
    cacheEntryExists: (id, feature) => options.store.cacheEntryExists(id, feature),
    readUsage: (userId, windows) => options.store.readUsage(userId, windows),
    async recordEvent(event) {
      await options.store.recordEvent(event);
      observation = event.status === 'refused_quota' || event.status === 'refused_budget'
        ? { kind: 'refused', status: event.status }
        : { kind: 'event', status: event.status };
    },
    async reserve(input, limits) {
      const result = await options.store.reserve(input, limits);
      if (result.kind === 'reserved') {
        reservation = { usageId: result.usageId, estimatedCostMicroUsd: input.estimatedCostMicroUsd };
        // Until settlement succeeds, the row counts at its estimate.
        observation = { kind: 'unsettled', estimatedCostMicroUsd: input.estimatedCostMicroUsd };
      }
      else {
        observation = { kind: 'refused', status: result.kind };
      }
      return result;
    },
    async settleSuccess(usageId, settlement, entry) {
      const stored = await options.store.settleSuccess(usageId, settlement, entry);
      if (reservation?.usageId === usageId) {
        observation = settled(reservation.estimatedCostMicroUsd, settlement);
      }
      return stored;
    },
    async settleFailure(usageId, settlement) {
      const changed = await options.store.settleFailure(usageId, settlement);
      if (reservation?.usageId === usageId) {
        observation = settled(reservation.estimatedCostMicroUsd, settlement);
      }
      return changed;
    },
  };

  const modules = new Map<string, LlmModule>();
  function forModel(model: string): LlmModule {
    const existing = modules.get(model);
    if (existing) {
      return existing;
    }
    const config: LlmConfig = {
      // `fake` for both offline modes: models get the `fake:` prefix and createLlmModule can never build the OpenAI adapter.
      provider: options.mode.kind === 'live' ? 'openai' : 'fake',
      apiKey: options.mode.kind === 'live' ? options.mode.apiKey : null,
      models: { fast: model, detail: model },
      enabled: true,
      limits: {
        // D-27 defaults; they don't apply to system jobs, which count toward the global budgets only.
        requestsPerDay: { lookup: 30, details: 10 },
        tokensPerDay: 50_000,
        dailyBudgetMicroUsd: options.capMicroUsd,
        monthlyBudgetMicroUsd: options.capMicroUsd,
      },
    };
    const module = createLlmModule({
      db: STORE_ONLY,
      config,
      clock: options.clock ?? systemClock,
      store,
      ...(options.mode.kind === 'stub' ? { provider: options.mode.provider } : {}),
      log: message => console.warn(message),
    });
    modules.set(model, module);
    return module;
  }

  return {
    providerKind: options.mode.kind,
    forModel,
    takeObservation() {
      const current = observation;
      observation = null;
      reservation = null;
      return current;
    },
  };
}
