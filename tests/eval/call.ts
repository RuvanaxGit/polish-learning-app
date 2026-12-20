import {
  costMicroUsd,
  estimatedCostMicroUsd,
  estimateRequest,
  priceForModel,
} from '../../server/core/modules/llm/index';
import type {
  GatewayResult,
  LlmFeature,
  LlmModule,
  PromptDefinition,
  ProviderErrorKind,
  RequestEstimate,
} from '../../server/core/modules/llm/index';
import { LlmFailedError, LlmUnavailableError, QuotaExceededError } from '../../server/core/shared/errors';
import type { EvalBudget } from './budget';
import type { EvalGateway, LedgerObservation, LedgerUsage } from './gateway';

/**
 * Three separate layers: schema validity (refusal, provider_error,
 * schema_invalid), content completeness (content_incomplete: refine rejected a
 * well-formed output for missing required content, D-40), and other refine
 * rejections (refine_failed). `refused`: the gateway refused the reservation
 * (budget), so nothing was sent. Linguistic correctness is scored separately.
 */
export type CallStatus = 'ok' | 'refusal' | 'provider_error' | 'schema_invalid' | 'content_incomplete' | 'refine_failed' | 'refused';

export type CallRecord = Readonly<{
  callId: string;
  feature: LlmFeature;
  promptVersion: string;
  model: string;
  variant: string;
  repetition: number;
  /** Golden item id or lexeme, never user data. */
  subject: string;
  language: string | null;
  /** The production prompt timeout: evaluation calls run through the unchanged gateway. */
  timeoutMs: number;
  productionTimeoutMs: number;
  status: CallStatus;
  errorKind: ProviderErrorKind | null;
  /** The gateway's error code for a rejected output (invalid_output, content_incomplete, refine_invalid, ...). */
  refineReason: string | null;
  /** Refine warnings are not passed through the gateway; always empty. */
  warnings: readonly string[];
  /** Token counts as recorded in the ledger (cache-write and reasoning tokens are not recorded there). */
  usage: LedgerUsage | null;
  estimate: RequestEstimate;
  estimatedCostMicroUsd: number;
  chargedCostMicroUsd: number;
  /** `estimate` = usage unknown or unpriceable; the gateway charged the estimate. */
  accounting: 'actual' | 'estimate';
  /** Where the answer came from: `provider` for a fresh call; `cache`/`deduplicated` cost nothing. */
  source: 'provider' | 'cache' | 'deduplicated' | null;
  latencyMs: number;
  /** Refined output when `status === 'ok'`. */
  output: unknown;
}>;

export type CallSpec<I, O, R = O> = Readonly<{
  callId: string;
  prompt: PromptDefinition<I, O, R>;
  /** The gateway request; cache-only fields (revisions) are stripped by the prompt before sending. */
  input: I;
  model: string;
  variant: string;
  repetition: number;
  subject: string;
  language: string | null;
  /** The gateway call, e.g. `llm => llm.lookup(input, SYSTEM_JOB)`. */
  run: (llm: LlmModule) => Promise<GatewayResult<R>>;
}>;

// Configuration or account problems: every further call would fail the same way.
const STOPPING_ERRORS: readonly string[] = ['insufficient_quota', 'auth', 'bad_request'];
const PROVIDER_ERROR_KINDS: readonly ProviderErrorKind[] = ['timeout', 'rate_limited', 'insufficient_quota', 'auth', 'bad_request', 'server', 'network', 'incomplete', 'invalid_output', 'unknown'];

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}

type Outcome
  = | Readonly<{ kind: 'value'; value: unknown; source: 'provider' | 'cache' | 'deduplicated' }>
    | Readonly<{ kind: 'refusal'; source: 'provider' | 'cache' | 'deduplicated' }>
    | Readonly<{ kind: 'failed'; code: string }>
    | Readonly<{ kind: 'refused' }>
    | Readonly<{ kind: 'exception'; name: string }>;

function statusOf(outcome: Outcome): Readonly<{ status: CallStatus; errorKind: ProviderErrorKind | null; reason: string | null }> {
  switch (outcome.kind) {
    case 'value':
      return { status: 'ok', errorKind: null, reason: null };
    case 'refusal':
      return { status: 'refusal', errorKind: null, reason: null };
    case 'refused':
      return { status: 'refused', errorKind: null, reason: null };
    case 'exception':
      return { status: 'provider_error', errorKind: 'unknown', reason: `exception:${outcome.name}` };
    case 'failed':
      // Output the provider returned but that failed the schema (in the adapter or the gateway's re-validation).
      if (outcome.code === 'invalid_output' || outcome.code === 'cache_invalid') {
        return { status: 'schema_invalid', errorKind: outcome.code === 'invalid_output' ? 'invalid_output' : null, reason: outcome.code };
      }
      if (outcome.code === 'content_incomplete') {
        return { status: 'content_incomplete', errorKind: null, reason: outcome.code };
      }
      if (outcome.code === 'refine_invalid') {
        return { status: 'refine_failed', errorKind: null, reason: outcome.code };
      }
      return { status: 'provider_error', errorKind: (PROVIDER_ERROR_KINDS as readonly string[]).includes(outcome.code) ? outcome.code as ProviderErrorKind : 'unknown', reason: outcome.code };
  }
}

/**
 * The charge the gateway recorded for this call, and whether it is an actual
 * cost. The gateway charges the estimate when usage is unknown (D-45); that is
 * `estimate` accounting here and stops the run, as before.
 */
function chargeOf(observation: LedgerObservation | null, estimated: number, model: string): Readonly<{ charged: number; accounting: CallRecord['accounting']; usage: LedgerUsage | null; latencyMs: number; errorCode: string | null; stop: string | null }> {
  if (observation === null || observation.kind === 'event' || observation.kind === 'refused') {
    return { charged: 0, accounting: 'actual', usage: null, latencyMs: 0, errorCode: null, stop: null };
  }
  if (observation.kind === 'unsettled') {
    // Reserved but never settled (gateway failure): the row stays `reserved`, charged at its estimate.
    return { charged: observation.estimatedCostMicroUsd, accounting: 'estimate', usage: null, latencyMs: 0, errorCode: null, stop: 'gateway_unsettled' };
  }
  const usage = observation.usage;
  const known = usage.inputTokens + usage.outputTokens > 0;
  let stop: string | null = null;
  let accounting: CallRecord['accounting'] = 'actual';
  if (known) {
    try {
      // Fails for usage the price table can't price; the gateway then charged the estimate (D-45).
      costMicroUsd(usage, priceForModel(model));
    }
    catch (error) {
      accounting = 'estimate';
      stop = `accounting_error:${errorName(error)}`;
    }
  }
  else if (observation.chargedCostMicroUsd === estimated && observation.chargedCostMicroUsd > 0) {
    accounting = 'estimate';
  }
  return { charged: observation.chargedCostMicroUsd, accounting, usage: known ? usage : null, latencyMs: observation.latencyMs ?? 0, errorCode: observation.errorCode, stop };
}

/**
 * One accounted call through the gateway. Pre-call: price lookup (throws for
 * unknown models), the gateway's own estimate, harness budget authorization
 * (throws EvalStop). The gateway then reserves (and may refuse), calls, and
 * settles; the charge recorded in its ledger is what the harness counts.
 * Once the gateway has been called, this always returns a record, so a paid
 * call is never lost from the report.
 */
export async function executeCall<I, O, R = O>(
  deps: Readonly<{ gateway: EvalGateway; budget: EvalBudget }>,
  spec: CallSpec<I, O, R>,
): Promise<Readonly<{ record: CallRecord; value: R | null }>> {
  const { prompt } = spec;
  const price = priceForModel(spec.model);
  const estimate = estimateRequest({ instructions: prompt.instructions, input: prompt.toModelInput(spec.input), schema: prompt.schema, maxOutputTokens: prompt.maxOutputTokens });
  const estimatedCost = estimatedCostMicroUsd(estimate, price);

  deps.budget.authorize(estimatedCost);
  deps.gateway.takeObservation();
  let outcome: Outcome;
  let value: R | null = null;
  try {
    const result = await spec.run(deps.gateway.forModel(spec.model));
    if (result.kind === 'value') {
      value = result.value;
      outcome = { kind: 'value', value: result.value, source: result.source };
    }
    else {
      outcome = { kind: 'refusal', source: result.source };
    }
  }
  catch (error) {
    if (error instanceof LlmFailedError) {
      outcome = { kind: 'failed', code: error.kind };
    }
    else if (error instanceof LlmUnavailableError || error instanceof QuotaExceededError) {
      outcome = { kind: 'refused' };
    }
    else {
      outcome = { kind: 'exception', name: errorName(error) };
    }
  }

  const observation = deps.gateway.takeObservation();
  const charge = chargeOf(observation, estimatedCost, spec.model);
  deps.budget.settle(charge.charged);
  if (charge.errorCode !== null && STOPPING_ERRORS.includes(charge.errorCode)) {
    deps.budget.stop(`provider_${charge.errorCode}`);
  }
  if (outcome.kind === 'refused') {
    deps.budget.stop(`gateway_${observation?.kind === 'refused' ? observation.status : 'refused'}`);
  }
  if (outcome.kind === 'exception') {
    deps.budget.stop(`gateway_exception:${outcome.name}`);
  }
  if (charge.stop !== null) {
    deps.budget.stop(charge.stop);
  }
  if (charge.accounting === 'estimate') {
    deps.budget.stop('usage_unknown');
  }
  else if (charge.charged > estimatedCost) {
    deps.budget.stop('actual_cost_exceeded_estimate');
  }

  const { status, errorKind, reason } = statusOf(outcome);
  return {
    value,
    record: {
      callId: spec.callId,
      feature: prompt.feature,
      promptVersion: prompt.version,
      model: spec.model,
      variant: spec.variant,
      repetition: spec.repetition,
      subject: spec.subject,
      language: spec.language,
      timeoutMs: prompt.timeoutMs,
      productionTimeoutMs: prompt.timeoutMs,
      status,
      errorKind,
      refineReason: reason,
      warnings: [],
      usage: charge.usage,
      estimate,
      estimatedCostMicroUsd: estimatedCost,
      chargedCostMicroUsd: charge.charged,
      accounting: charge.accounting,
      source: outcome.kind === 'value' || outcome.kind === 'refusal' ? outcome.source : null,
      latencyMs: charge.latencyMs,
      output: value,
    },
  };
}
