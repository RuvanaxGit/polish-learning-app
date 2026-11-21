import { z } from 'zod';
import type { ZodType } from 'zod';

/** Published prices in USD per 1M tokens. `null` = unknown. */
export type ModelPrice = Readonly<{
  inputUsdPerMTok: number;
  /** Cache reads; unknown = charged at the full input price. */
  cachedInputUsdPerMTok: number | null;
  /** Cache writes with 30-minute / 12-hour retention; unknown = writes can't be priced (fail closed). */
  cacheWrite30mUsdPerMTok: number | null;
  cacheWrite12hUsdPerMTok: number | null;
  outputUsdPerMTok: number;
  /** The prices hold up to this many input tokens (short context); above it, pricing fails closed. */
  maxInputTokens: number;
}>;

/**
 * Provider-reported token counts. Cache reads and writes are subsets of
 * `inputTokens`; output includes reasoning tokens.
 */
export type TokenUsage = Readonly<{
  inputTokens: number;
  cachedInputTokens: number;
  cacheWrite30mTokens?: number;
  cacheWrite12hTokens?: number;
  outputTokens: number;
}>;

export type RequestEstimate = Readonly<{
  inputTokens: number;
  maxOutputTokens: number;
}>;

// Pessimistic heuristic, NOT a guaranteed bound: English prose averages ~4
// characters per token and Polish ~3, so 2 usually overestimates. The JSON
// schema of the structured output is billed as input too, so it is included.
const CHARACTERS_PER_TOKEN_ASSUMED = 2;
const REQUEST_OVERHEAD_TOKENS = 64;

function codePointLength(value: string): number {
  return [...value].length;
}

/**
 * Pre-call token estimate (ARCHITECTURE.md 9.2.1). The output part is a hard
 * provider limit (`max_output_tokens`, which includes reasoning). The input part
 * is a HEURISTIC, not an upper bound: unusual text can tokenize at fewer than 2
 * characters per token, and the provider may count framing or schema tokens we
 * can't see. Callers must compare actual usage with the estimate afterwards.
 */
export function estimateRequest(parts: Readonly<{
  instructions: string;
  input: string;
  schema: ZodType;
  maxOutputTokens: number;
}>): RequestEstimate {
  const schemaJson = JSON.stringify(z.toJSONSchema(parts.schema));
  const characters = codePointLength(parts.instructions) + codePointLength(parts.input) + codePointLength(schemaJson);
  return {
    inputTokens: Math.ceil(characters / CHARACTERS_PER_TOKEN_ASSUMED) + REQUEST_OVERHEAD_TOKENS,
    maxOutputTokens: parts.maxOutputTokens,
  };
}

/** USD per 1M tokens equals micro-USD per token; ×1000 gives integer nano-USD per token. */
function nanoUsdPerToken(usdPerMTok: number): number {
  const nano = Math.round(usdPerMTok * 1000);
  if (!Number.isFinite(usdPerMTok) || usdPerMTok < 0 || Math.abs(nano - usdPerMTok * 1000) > 1e-6) {
    throw new RangeError('Model price must be a non-negative USD amount with at most 3 decimals per 1M tokens');
  }
  return nano;
}

function assertTokenCount(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError('Token counts must be non-negative integers');
  }
}

/**
 * Cost in integer micro-USD, rounded up. Cache reads are priced at the cached
 * rate when known, otherwise at the full input rate; cache writes at their
 * retention's rate. Throws (callers fail closed) for input beyond the price's
 * context limit or cache writes without a known price.
 */
export function costMicroUsd(usage: TokenUsage, price: ModelPrice): number {
  const write30m = usage.cacheWrite30mTokens ?? 0;
  const write12h = usage.cacheWrite12hTokens ?? 0;
  for (const count of [usage.inputTokens, usage.cachedInputTokens, write30m, write12h, usage.outputTokens]) {
    assertTokenCount(count);
  }
  if (usage.inputTokens > price.maxInputTokens) {
    throw new RangeError('Input exceeds the context length the recorded prices apply to');
  }

  const cached = Math.min(usage.cachedInputTokens, usage.inputTokens);
  const written30m = Math.min(write30m, usage.inputTokens - cached);
  const written12h = Math.min(write12h, usage.inputTokens - cached - written30m);
  const plain = usage.inputTokens - cached - written30m - written12h;
  if ((written30m > 0 && price.cacheWrite30mUsdPerMTok === null) || (written12h > 0 && price.cacheWrite12hUsdPerMTok === null)) {
    throw new RangeError('Cache writes reported without a recorded cache-write price');
  }

  const nano = plain * nanoUsdPerToken(price.inputUsdPerMTok)
    + cached * nanoUsdPerToken(price.cachedInputUsdPerMTok ?? price.inputUsdPerMTok)
    + written30m * nanoUsdPerToken(price.cacheWrite30mUsdPerMTok ?? 0)
    + written12h * nanoUsdPerToken(price.cacheWrite12hUsdPerMTok ?? 0)
    + usage.outputTokens * nanoUsdPerToken(price.outputUsdPerMTok);
  return Math.ceil(nano / 1000);
}

/**
 * Estimated cost: all input at the most expensive input-side rate (plain or
 * cache write), output at the limit. Only as reliable as the input estimate.
 */
export function estimatedCostMicroUsd(estimate: RequestEstimate, price: ModelPrice): number {
  const writeRates = [price.cacheWrite30mUsdPerMTok, price.cacheWrite12hUsdPerMTok].filter(rate => rate !== null);
  const inputRate = Math.max(price.inputUsdPerMTok, ...writeRates);
  return costMicroUsd(
    { inputTokens: estimate.inputTokens, cachedInputTokens: 0, outputTokens: estimate.maxOutputTokens },
    { ...price, inputUsdPerMTok: inputRate },
  );
}

export function usdToMicroUsd(usd: number): number {
  if (!Number.isFinite(usd) || usd < 0) {
    throw new RangeError('USD amount must be non-negative');
  }
  return Math.round(usd * 1_000_000);
}
