import { describe, expect, it } from 'vitest';
import type { ModelPrice } from './accounting';
import { chargeFor, isOperatorAlert } from './settlement';
import type { CallErrorKind } from './settlement';

const price: ModelPrice = { inputUsdPerMTok: 1, cachedInputUsdPerMTok: 0.05, cacheWrite30mUsdPerMTok: 1.25, cacheWrite12hUsdPerMTok: 2.5, outputUsdPerMTok: 5, maxInputTokens: 272_000 };
const estimate = { tokens: 6_000, costMicroUsd: 22_000 };
const usage = { inputTokens: 762, cachedInputTokens: 0, outputTokens: 755 };
const actual = { chargedTokens: 1_517, chargedCostMicroUsd: 762 + 755 * 5, basis: 'actual' };
const byEstimate = { chargedTokens: 6_000, chargedCostMicroUsd: 22_000, basis: 'estimate' };
const zero = { chargedTokens: 0, chargedCostMicroUsd: 0, basis: 'zero' };

describe('chargeFor (ARCHITECTURE 9.2.1, plan 7.1 step 7, R2-6)', () => {
  it('charges actual usage for successes and refusals, the estimate when usage is unknown', () => {
    expect(chargeFor({ kind: 'ok', usage }, estimate, price)).toEqual(actual);
    expect(chargeFor({ kind: 'refusal', usage }, estimate, price)).toEqual(actual);
    expect(chargeFor({ kind: 'ok', usage: null }, estimate, price)).toEqual(byEstimate);
  });

  it('records an actual cost above the estimate truthfully (overshoot)', () => {
    const big = { inputTokens: 10_000, cachedInputTokens: 0, outputTokens: 4_000 };
    expect(chargeFor({ kind: 'ok', usage: big }, estimate, price)).toEqual({ chargedTokens: 14_000, chargedCostMicroUsd: 30_000, basis: 'actual' });
  });

  it.each([
    ['timeout', null, byEstimate],
    ['network', null, byEstimate],
    ['server', null, byEstimate],
    ['server', usage, actual],
    ['invalid_output', usage, actual],
    ['incomplete', usage, actual],
    ['incomplete', null, byEstimate],
    ['unknown', null, byEstimate],
    ['rate_limited', null, zero],
    ['bad_request', null, zero],
    ['insufficient_quota', null, zero],
    ['insufficient_quota', usage, zero],
    ['auth', usage, zero],
  ] as const)('%s (usage %s)', (error: CallErrorKind, reported, expected) => {
    expect(chargeFor({ kind: 'error', error, usage: reported }, estimate, price)).toEqual(expected);
  });

  it('fails closed to the estimate when reported usage cannot be priced', () => {
    expect(chargeFor({ kind: 'ok', usage: { ...usage, inputTokens: 300_000 } }, estimate, price)).toEqual(byEstimate);
  });

  it('flags account-level errors for the operator', () => {
    expect(isOperatorAlert('insufficient_quota')).toBe(true);
    expect(isOperatorAlert('auth')).toBe(true);
    expect(isOperatorAlert('timeout')).toBe(false);
  });
});
