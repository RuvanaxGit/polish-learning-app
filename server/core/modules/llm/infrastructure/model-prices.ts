import type { ModelPrice } from '../domain/accounting';

// OpenAI Standard-tier prices in USD per 1M tokens, short context (≤ 272K input
// tokens), verified 2026-11-15 against https://developers.openai.com/api/docs/pricing.
// Re-verify and update the date when models or prices change.
//
// Conditions:
// - Long context (> 272K input tokens) is priced higher; `maxInputTokens` makes
//   pricing fail closed above it. Our prompts are a few thousand tokens.
// - Batch, Flex, and Priority tiers are not used.
// - Regional (data residency) and FedRAMP endpoints carry a 10% uplift; we call
//   the default endpoint, so it doesn't apply. Add it here before using those.
// - Cache writes (30-minute / 12-hour retention) are billed above the input rate
//   and reported in usage; they are charged at these rates.
// A model that is not listed has no price, and every caller fails closed.
const SHORT_CONTEXT_MAX_INPUT_TOKENS = 272_000;

const MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
  'gpt-6-luna': { inputUsdPerMTok: 0.10, cachedInputUsdPerMTok: 0.01, cacheWrite30mUsdPerMTok: 0.125, cacheWrite12hUsdPerMTok: 0.25, outputUsdPerMTok: 0.50, maxInputTokens: SHORT_CONTEXT_MAX_INPUT_TOKENS },
  'gpt-6.1-terra': { inputUsdPerMTok: 1, cachedInputUsdPerMTok: 0.05, cacheWrite30mUsdPerMTok: 1.25, cacheWrite12hUsdPerMTok: 2.5, outputUsdPerMTok: 5, maxInputTokens: SHORT_CONTEXT_MAX_INPUT_TOKENS },
  'gpt-6.1-sol': { inputUsdPerMTok: 2, cachedInputUsdPerMTok: 0.10, cacheWrite30mUsdPerMTok: 2.5, cacheWrite12hUsdPerMTok: 5, outputUsdPerMTok: 10, maxInputTokens: SHORT_CONTEXT_MAX_INPUT_TOKENS },
  'gpt-6-astra': { inputUsdPerMTok: 10, cachedInputUsdPerMTok: 1, cacheWrite30mUsdPerMTok: 12.5, cacheWrite12hUsdPerMTok: 25, outputUsdPerMTok: 50, maxInputTokens: SHORT_CONTEXT_MAX_INPUT_TOKENS },
};

export class UnknownModelPriceError extends Error {
  override readonly name = 'UnknownModelPriceError';

  constructor(readonly model: string) {
    super(`No price recorded for model "${model}"`);
  }
}

export function pricedModels(): readonly string[] {
  return Object.keys(MODEL_PRICES);
}

/** Fails closed: throws for any model without a recorded price. */
export function priceForModel(model: string): ModelPrice {
  const price = Object.hasOwn(MODEL_PRICES, model) ? MODEL_PRICES[model] : undefined;
  if (!price) {
    throw new UnknownModelPriceError(model);
  }
  return price;
}
