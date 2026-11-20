// Public API of the llm module (ARCHITECTURE.md section 4).
//
// Phase 3 steps 3.1–3.2 (evaluation kit, frozen prompts D-43): prompts,
// accounting, the provider port and its OpenAI adapter, and the price table.
// The gateway (cache, quotas, usage ledger) and the fake provider, which will
// serve fixtures/, arrive in step 3.5; until then nothing in the app calls a
// provider.

export type { LlmFeature, ModelTier, PromptDefinition, QuotaBucket, RefineFailureCategory, RefineResult } from './domain/prompt';
export type { ModelPrice, RequestEstimate, TokenUsage } from './domain/accounting';
export { costMicroUsd, estimatedCostMicroUsd, estimateRequest, usdToMicroUsd } from './domain/accounting';
export type { LlmProvider, ProviderErrorKind, ProviderRequest, ProviderResult, ProviderUsage } from './application/ports';

export { lookupPrompt, LOOKUP_PROMPT_VERSION } from './prompts/lookup.v1';
export type { LookupAnalysis, LookupOutput, LookupPromptInput } from './prompts/lookup.v1';
export { lookupAnalysisOnlyPrompt } from './prompts/lookup-analysis-only.v1';
export type { LookupAnalysisOnlyInput, LookupAnalysisOnlyOutput } from './prompts/lookup-analysis-only.v1';
export { shortTranslationPrompt } from './prompts/short-translation.v1';
export type { ShortTranslationInput, ShortTranslationLexeme, ShortTranslationOutput } from './prompts/short-translation.v1';
export { detailsPrompt } from './prompts/details.v1';
export type { DetailsOutput, DetailsPromptInput } from './prompts/details.v1';
// Details v2 (D-40): v1 stays until v2 has passed its evaluation.
export { DETAILS_V2_VERSIONS, detailsPromptFor, detailsV2Prompts, detailsVariantFor } from './prompts/details.v2';
export type { DetailsV2Prompt, DetailsV2PromptInput, DetailsVariant } from './prompts/details.v2';

export { priceForModel, pricedModels, UnknownModelPriceError } from './infrastructure/model-prices';
export { createOpenAiProvider } from './infrastructure/openai-provider';
