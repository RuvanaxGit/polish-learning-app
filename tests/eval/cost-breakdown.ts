import type { ModelPrice, ProviderUsage } from '../../server/core/modules/llm/index';

// Reporting only: splits a call's cost into its parts, using the same token
// allocation as costMicroUsd (cache reads and writes are subsets of input).
// Parts are unrounded micro-USD, so their sum can differ from the charged
// (rounded-up) cost by less than 1 micro-USD per call.

export type CostBreakdown = Readonly<{
  plainInputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  plainInputMicroUsd: number;
  cacheReadMicroUsd: number;
  cacheWriteMicroUsd: number;
  outputMicroUsd: number;
  /** What the cache writes cost above the plain input rate. */
  cacheWritePremiumMicroUsd: number;
}>;

export function costBreakdown(usage: ProviderUsage, price: ModelPrice): CostBreakdown {
  const cached = Math.min(usage.cachedInputTokens, usage.inputTokens);
  const written30m = Math.min(usage.cacheWrite30mTokens, usage.inputTokens - cached);
  const written12h = Math.min(usage.cacheWrite12hTokens, usage.inputTokens - cached - written30m);
  const plain = usage.inputTokens - cached - written30m - written12h;
  const write30mRate = price.cacheWrite30mUsdPerMTok ?? price.inputUsdPerMTok;
  const write12hRate = price.cacheWrite12hUsdPerMTok ?? price.inputUsdPerMTok;
  // USD per 1M tokens equals micro-USD per token.
  const cacheWriteMicroUsd = written30m * write30mRate + written12h * write12hRate;
  return {
    plainInputTokens: plain,
    cacheReadTokens: cached,
    cacheWriteTokens: written30m + written12h,
    outputTokens: usage.outputTokens,
    plainInputMicroUsd: plain * price.inputUsdPerMTok,
    cacheReadMicroUsd: cached * (price.cachedInputUsdPerMTok ?? price.inputUsdPerMTok),
    cacheWriteMicroUsd,
    outputMicroUsd: usage.outputTokens * price.outputUsdPerMTok,
    cacheWritePremiumMicroUsd: cacheWriteMicroUsd - (written30m + written12h) * price.inputUsdPerMTok,
  };
}
