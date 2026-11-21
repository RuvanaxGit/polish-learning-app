import { costMicroUsd } from './accounting';
import type { ModelPrice, TokenUsage } from './accounting';

/** Mirrors the provider port's normalized error kinds (application/ports.ts). */
export type CallErrorKind = 'timeout' | 'rate_limited' | 'insufficient_quota' | 'auth' | 'bad_request' | 'server' | 'network' | 'incomplete' | 'invalid_output' | 'unknown';

/** What a finished provider call counts (ARCHITECTURE 9.2.1, plan 7.1 step 7, R2-6). */
export type Charge = Readonly<{
  chargedTokens: number;
  chargedCostMicroUsd: number;
  /** Where the charge came from (tests and logs). */
  basis: 'actual' | 'estimate' | 'zero';
}>;

export type Estimate = Readonly<{ tokens: number; costMicroUsd: number }>;

/** The outcome of one provider call, after schema validation and refine. */
export type CallOutcome
  = | Readonly<{ kind: 'ok'; usage: TokenUsage | null }>
    | Readonly<{ kind: 'refusal'; usage: TokenUsage | null }>
    | Readonly<{ kind: 'error'; error: CallErrorKind; usage: TokenUsage | null }>;

function actual(usage: TokenUsage, price: ModelPrice): Charge | null {
  try {
    return { chargedTokens: usage.inputTokens + usage.outputTokens, chargedCostMicroUsd: costMicroUsd(usage, price), basis: 'actual' };
  }
  catch {
    // Usage that can't be priced (beyond the price's context limit, unknown
    // cache-write price): fail closed and charge the estimate.
    return null;
  }
}

/**
 * Charge for a finished call. Reported usage is charged as actual cost
 * (refusals, invalid or incomplete output, content rejected by refine, 5xx).
 * Without usage:
 * - timeout, network error, 5xx, invalid output, unknown: the estimate (the
 *   provider may have billed it; a network error can't tell whether the
 *   request was sent, so it is charged conservatively);
 * - rate limited, bad request: 0 (not processed; R2-6);
 * - insufficient_quota, auth: always 0 (account problem, operator alert).
 */
export function chargeFor(outcome: CallOutcome, estimate: Estimate, price: ModelPrice): Charge {
  const zero: Charge = { chargedTokens: 0, chargedCostMicroUsd: 0, basis: 'zero' };
  const byEstimate: Charge = { chargedTokens: estimate.tokens, chargedCostMicroUsd: estimate.costMicroUsd, basis: 'estimate' };

  if (outcome.kind === 'error' && (outcome.error === 'insufficient_quota' || outcome.error === 'auth')) {
    return zero;
  }
  if (outcome.usage) {
    return actual(outcome.usage, price) ?? byEstimate;
  }
  if (outcome.kind === 'error' && (outcome.error === 'rate_limited' || outcome.error === 'bad_request')) {
    return zero;
  }
  return byEstimate;
}

/** Account-level failures that need an operator, not a retry. */
export function isOperatorAlert(error: CallErrorKind): boolean {
  return error === 'insufficient_quota' || error === 'auth';
}
