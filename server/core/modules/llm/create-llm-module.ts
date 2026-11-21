import type { LlmConfig } from '../../config';
import type { Database } from '../../db/client';
import type { Clock } from '../../shared/clock';
import { detailsSchema } from '../../../../shared/contracts/details';
import type { Details } from '../../../../shared/contracts/details';
import { createGateway } from './application/gateway';
import type { GatewayContext, GatewayFeature, GatewayResult } from './application/gateway';
import { getUsageSummary } from './application/get-usage-summary';
import type { LlmProvider, LlmStore } from './application/ports';
import type { UsageSummary } from './domain/usage-summary';
import { createDrizzleLlmStore } from './infrastructure/drizzle-llm-store';
import { createFakeProvider, FAKE_MODEL_PREFIX } from './infrastructure/fake-provider';
import { priceForModel } from './infrastructure/model-prices';
import { createOpenAiProvider } from './infrastructure/openai-provider';
import { detailsPromptFor } from './prompts/details.v2';
import type { DetailsV2PromptInput } from './prompts/details.v2';
import { lookupPrompt } from './prompts/lookup.v1';
import type { LookupOutput, LookupPromptInput } from './prompts/lookup.v1';
import { shortTranslationPrompt } from './prompts/short-translation.v1';
import type { ShortTranslationInput, ShortTranslationLexeme, ShortTranslationOutput } from './prompts/short-translation.v1';

/**
 * Lookup request. `morphRevision` is part of the cache key but not of the model
 * payload (plan R2-3): after an operator invalidates a form's analyses, every
 * language variant of the old cached output is bypassed.
 */
export type LookupRequest = LookupPromptInput & Readonly<{ morphRevision: number }>;

/**
 * Short-translation request. Each lexeme's translation `revision` is part of
 * the cache key but not of the model payload (plan R2-1/R2-3).
 */
export type ShortTranslationRequest = Readonly<{
  lexemes: readonly (ShortTranslationLexeme & Readonly<{ revision: number }>)[];
  language: ShortTranslationInput['language'];
}>;

export type LlmModuleDeps = Readonly<{
  db: Database;
  config: LlmConfig;
  clock: Clock;
  /** Tests only: replaces the configured provider (still accounted like a real one). */
  provider?: LlmProvider;
  /** Tests only: replaces the database store. */
  store?: LlmStore;
  log?: (message: string) => void;
}>;

/** Strips the fake prefix: fake results are accounted at the real model's price. */
function pricingModel(model: string): string {
  return model.startsWith(FAKE_MODEL_PREFIX) ? model.slice(FAKE_MODEL_PREFIX.length) : model;
}

const lookupFeature: GatewayFeature<LookupRequest, LookupOutput, LookupOutput> = {
  prompt: lookupPrompt,
  resultSchema: lookupPrompt.schema,
  // A valid "no result" (ARCHITECTURE 9.4): not Polish, or no analyses (e.g. only a suggestion).
  isNegative: value => !value.isPolish || value.analyses.length === 0,
  targetLanguage: input => input.language,
};

const shortTranslationFeature: GatewayFeature<ShortTranslationRequest, ShortTranslationOutput, ShortTranslationOutput> = {
  prompt: shortTranslationPrompt,
  resultSchema: shortTranslationPrompt.schema,
  isNegative: () => false,
  targetLanguage: input => input.language,
};

function detailsFeature(input: DetailsV2PromptInput): GatewayFeature<DetailsV2PromptInput, unknown, Details> {
  return {
    prompt: detailsPromptFor(input.pos),
    resultSchema: detailsSchema,
    isNegative: () => false,
    targetLanguage: value => value.language,
  };
}

export type LlmModule = Readonly<{
  /** Lookup: analyses + short translations in the request language (frozen lookup-1-draft.2). */
  lookup: (input: LookupRequest, context: GatewayContext) => Promise<GatewayResult<LookupOutput>>;
  shortTranslation: (input: ShortTranslationRequest, context: GatewayContext) => Promise<GatewayResult<ShortTranslationOutput>>;
  /** Details v2 (D-40), prompt variant chosen by part of speech. */
  details: (input: DetailsV2PromptInput, context: GatewayContext) => Promise<GatewayResult<Details>>;
  /** Whether an active cache entry with this id exists for the feature (report targets, plan 4.5). Read only. */
  cacheEntryExists: (id: string, feature: 'details') => Promise<boolean>;
  /** The user's usage in the current UTC day and whether new uncached work could be accepted. Read only. */
  getUsageSummary: (userId: string) => Promise<UsageSummary>;
  providerId: string;
}>;

/**
 * Composition of the llm module (ARCHITECTURE 9). Model ids: the configured
 * real models (D-42); with the fake provider they get the `fake:` prefix so
 * fake output never shares a cache key with real output, while accounting
 * still uses the real model's price.
 */
export function createLlmModule(deps: LlmModuleDeps): LlmModule {
  const { config } = deps;
  const provider = deps.provider ?? (config.provider === 'openai'
    ? createOpenAiProvider({ apiKey: config.apiKey ?? '' })
    : createFakeProvider());
  const prefix = config.provider === 'fake' ? FAKE_MODEL_PREFIX : '';
  const store = deps.store ?? createDrizzleLlmStore(deps.db);
  const gateway = createGateway({
    store,
    provider,
    clock: deps.clock,
    config: {
      enabled: config.enabled,
      models: { fast: `${prefix}${config.models.fast}`, detail: `${prefix}${config.models.detail}` },
      limits: config.limits,
    },
    priceOf: model => priceForModel(pricingModel(model)),
    ...(deps.log ? { log: deps.log } : {}),
  });

  return {
    lookup: (input, context) => gateway.run(lookupFeature, input, context),
    shortTranslation: (input, context) => gateway.run(shortTranslationFeature, input, context),
    details: (input, context) => gateway.run(detailsFeature(input), input, context),
    cacheEntryExists: (id, feature) => store.cacheEntryExists(id, feature),
    getUsageSummary: getUsageSummary({ store, clock: deps.clock, enabled: config.enabled, limits: config.limits }),
    providerId: provider.id,
  };
}
