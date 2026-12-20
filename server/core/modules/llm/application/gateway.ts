import type { ZodType } from 'zod';
import { z } from 'zod';
import type { Clock } from '../../../shared/clock';
import { LlmFailedError, LlmUnavailableError, QuotaExceededError } from '../../../shared/errors';
import { estimatedCostMicroUsd, estimateRequest } from '../domain/accounting';
import type { ModelPrice } from '../domain/accounting';
import { cacheKey } from '../domain/cache-key';
import type { ModelTier, PromptDefinition } from '../domain/prompt';
import type { LlmLimits } from '../domain/quota';
import { chargeFor, isOperatorAlert } from '../domain/settlement';
import type { CallOutcome } from '../domain/settlement';
import type { CachedEntry, LlmProvider, LlmStore, ProviderResult, Settlement, UsageContext } from './ports';
import { createSingleFlight } from './single-flight';

// The LLM gateway (ARCHITECTURE 9.3; Phase 3 plan revision 2, 7.1 with R2-2 and
// R2-6). The only path from application code to a provider. Order:
//   cache read → kill switch → per-user single-flight → reserve → call → settle
// No database transaction or lock is held during the provider call: the
// reservation commits before the call, and settlement runs after it.

export type GatewayConfig = Readonly<{
  enabled: boolean;
  models: Readonly<Record<ModelTier, string>>;
  limits: LlmLimits;
}>;

export type GatewayDeps = Readonly<{
  store: LlmStore;
  provider: LlmProvider;
  clock: Clock;
  config: GatewayConfig;
  /** Price of a configured model; throws for an unpriced model (fail closed). */
  priceOf: (model: string) => ModelPrice;
  /** Operator alerts and unexpected failures; receives codes and error names only (AGENTS.md rule 5). */
  log?: (message: string) => void;
}>;

/** How a feature is run: its prompt, the schema of its cached value, and its cache-key language. */
export type GatewayFeature<I, O, R> = Readonly<{
  prompt: PromptDefinition<I, O, R>;
  /** Validates the refined value when it is read back from the cache (a JSON column). */
  resultSchema: ZodType<R>;
  /** A valid "no result" (e.g. not Polish) is cached with is_negative. */
  isNegative: (value: R) => boolean;
  targetLanguage: (input: I) => string | null;
}>;

export type GatewayResult<R>
  = | Readonly<{ kind: 'value'; value: R; negative: boolean; source: 'cache' | 'provider' | 'deduplicated'; cacheId: string }>
    | Readonly<{ kind: 'refusal'; source: 'cache' | 'provider' | 'deduplicated'; cacheId: string }>;

export type GatewayContext = Readonly<{
  /** From the authenticated session (AGENTS.md security rule 4); null only for system jobs. */
  userId: string | null;
}>;

/** What the leader of a flight produced; followers inherit it. */
type Outcome
  = | Readonly<{ kind: 'stored'; entry: CachedEntry }>
    | Readonly<{ kind: 'refused_quota'; resetsAt: Date }>
    | Readonly<{ kind: 'refused_budget' }>
    | Readonly<{ kind: 'failed'; code: string }>;

/** A model refusal is cached as this negative output. */
const REFUSAL_OUTPUT = { refusal: true } as const;
const refusalSchema = z.object({ refusal: z.literal(true) }).strict();

function usageOf(result: ProviderResult<unknown>) {
  return {
    inputTokens: result.usage?.inputTokens ?? 0,
    cachedInputTokens: Math.min(result.usage?.cachedInputTokens ?? 0, result.usage?.inputTokens ?? 0),
    outputTokens: result.usage?.outputTokens ?? 0,
  };
}

export type LlmGateway = ReturnType<typeof createGateway>;

export function createGateway(deps: GatewayDeps) {
  const { store, provider, clock, config, priceOf } = deps;
  const log = deps.log ?? ((message: string) => console.error(message));
  const flights = createSingleFlight<Outcome>();

  function errorName(error: unknown): string {
    return error instanceof Error ? error.name : typeof error;
  }

  /** Converts a stored row into the caller's result; a corrupt row is a failure, never served. */
  function fromStored<R>(feature: GatewayFeature<unknown, unknown, R>, entry: CachedEntry, source: GatewayResult<R>['source']): GatewayResult<R> {
    if (entry.isNegative && refusalSchema.safeParse(entry.output).success) {
      return { kind: 'refusal', source, cacheId: entry.id };
    }
    const parsed = feature.resultSchema.safeParse(entry.output);
    if (!parsed.success) {
      log(`[llm] cached output failed validation (cache ${entry.id}, ${feature.prompt.feature})`);
      throw new LlmFailedError('cache_invalid');
    }
    return { kind: 'value', value: parsed.data, negative: entry.isNegative, source, cacheId: entry.id };
  }

  function raise(outcome: Exclude<Outcome, { kind: 'stored' }>, context: UsageContext): never {
    switch (outcome.kind) {
      case 'refused_quota':
        throw new QuotaExceededError(context.bucket, outcome.resetsAt);
      case 'refused_budget':
        throw new LlmUnavailableError('budget');
      case 'failed':
        throw new LlmFailedError(outcome.code);
    }
  }

  /** The leader's work: reserve, call, settle. Never rejects. */
  async function lead<I, O, R>(feature: GatewayFeature<I, O, R>, input: I, context: UsageContext, targetLanguage: string | null): Promise<Outcome> {
    const { prompt } = feature;
    try {
      const price = priceOf(context.model);
      const modelInput = prompt.toModelInput(input);
      const estimate = estimateRequest({ instructions: prompt.instructions, input: modelInput, schema: prompt.schema, maxOutputTokens: prompt.maxOutputTokens });
      const estimated = { tokens: estimate.inputTokens + estimate.maxOutputTokens, costMicroUsd: estimatedCostMicroUsd(estimate, price) };

      const reservation = await store.reserve(
        { ...context, estimatedTokens: estimated.tokens, estimatedCostMicroUsd: estimated.costMicroUsd, at: clock.now() },
        config.limits,
      );
      if (reservation.kind !== 'reserved') {
        return reservation;
      }

      // No transaction or lock is open here.
      let result: ProviderResult<O>;
      try {
        result = await provider.complete({
          model: context.model,
          instructions: prompt.instructions,
          input: modelInput,
          schema: prompt.schema,
          schemaName: prompt.schemaName,
          maxOutputTokens: prompt.maxOutputTokens,
          timeoutMs: prompt.timeoutMs,
        });
      }
      catch (error) {
        // The port promises not to throw; if it does, the request may have been billed.
        log(`[llm] provider threw: ${errorName(error)}`);
        result = { kind: 'error', error: 'unknown', usage: null, latencyMs: 0, httpStatus: null };
      }

      // Defense in depth: validate again even though the adapter already did, then refine.
      let value: R | null = null;
      let errorCode: string | null = null;
      let callOutcome: CallOutcome;
      if (result.kind === 'ok') {
        const parsed = prompt.schema.safeParse(result.output);
        if (!parsed.success) {
          errorCode = 'invalid_output';
        }
        else {
          const refined = prompt.refine(parsed.data, input);
          if (refined.ok) {
            value = refined.value;
          }
          else {
            errorCode = refined.category === 'incomplete' ? 'content_incomplete' : 'refine_invalid';
          }
        }
        callOutcome = { kind: 'ok', usage: result.usage };
      }
      else if (result.kind === 'refusal') {
        callOutcome = { kind: 'refusal', usage: result.usage };
      }
      else {
        errorCode = result.error;
        callOutcome = { kind: 'error', error: result.error, usage: result.usage };
        if (isOperatorAlert(result.error)) {
          log(`[llm] OPERATOR ALERT: provider ${result.error} (${context.model})`);
        }
      }

      const charge = chargeFor(callOutcome, estimated, price);
      const succeeded = value !== null || result.kind === 'refusal';
      const settlement: Settlement = {
        status: succeeded ? 'succeeded' : 'failed',
        chargedTokens: charge.chargedTokens,
        chargedCostMicroUsd: charge.chargedCostMicroUsd,
        ...usageOf(result),
        latencyMs: result.latencyMs,
        errorCode,
        at: clock.now(),
      };

      if (!succeeded) {
        await store.settleFailure(reservation.usageId, settlement);
        return { kind: 'failed', code: errorCode ?? 'unknown' };
      }
      const entry = await store.settleSuccess(reservation.usageId, settlement, {
        cacheKey: context.cacheKey,
        feature: prompt.feature,
        promptVersion: prompt.version,
        model: context.model,
        targetLanguage,
        input,
        output: value ?? REFUSAL_OUTPUT,
        isNegative: value === null ? true : feature.isNegative(value),
      });
      return { kind: 'stored', entry };
    }
    catch (error) {
      // Pricing, reservation, or settlement failed. A reservation that could
      // not be settled stays `reserved` and keeps counting at its estimate.
      log(`[llm] gateway failure (${prompt.feature}): ${errorName(error)}`);
      return { kind: 'failed', code: 'internal' };
    }
  }

  async function run<I, O, R>(feature: GatewayFeature<I, O, R>, input: I, context: GatewayContext): Promise<GatewayResult<R>> {
    const { prompt } = feature;
    const model = config.models[prompt.modelTier];
    const targetLanguage = feature.targetLanguage(input);
    const key = cacheKey({ feature: prompt.feature, promptVersion: prompt.version, model, targetLanguage, input });
    const usage: UsageContext = { userId: context.userId, feature: prompt.feature, bucket: prompt.quotaBucket, model, promptVersion: prompt.version, cacheKey: key };
    const typed = feature as GatewayFeature<unknown, unknown, R>;

    // 1. Cache read: cached content is served even when LLM work is disabled (N-5).
    const hit = await store.findActiveCache(key);
    if (hit) {
      const result = fromStored(typed, hit, 'cache');
      await store.recordEvent({ ...usage, status: 'cache_hit', errorCode: null, at: clock.now() });
      return result;
    }

    // 2. Kill switch: refuses uncached work only.
    if (!config.enabled) {
      await store.recordEvent({ ...usage, status: 'refused_disabled', errorCode: null, at: clock.now() });
      throw new LlmUnavailableError('disabled');
    }

    // 3. Single-flight per (user, cache key).
    const { outcome, role } = await flights.join(`${context.userId ?? 'system'}|${key}`, () => lead(feature, input, usage, targetLanguage));

    if (role === 'follower') {
      // A follower never reaches the provider and is charged 0 (R2-2 table).
      const status = outcome.kind === 'refused_quota' || outcome.kind === 'refused_budget' ? outcome.kind : 'deduplicated';
      await store.recordEvent({ ...usage, status, errorCode: outcome.kind === 'failed' ? outcome.code : null, at: clock.now() });
    }
    if (outcome.kind !== 'stored') {
      raise(outcome, usage);
    }
    return fromStored(typed, outcome.entry, role === 'leader' ? 'provider' : 'deduplicated');
  }

  return { run };
}
