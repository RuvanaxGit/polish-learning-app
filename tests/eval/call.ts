import {
  costMicroUsd,
  estimatedCostMicroUsd,
  estimateRequest,
  priceForModel,
} from '../../server/core/modules/llm/index';
import type {
  LlmFeature,
  LlmProvider,
  PromptDefinition,
  ProviderErrorKind,
  ProviderResult,
  ProviderUsage,
  RequestEstimate,
} from '../../server/core/modules/llm/index';
import type { EvalBudget } from './budget';

/**
 * Three separate layers: schema validity (refusal, provider_error,
 * schema_invalid), content completeness (content_incomplete: refine rejected a
 * well-formed output for missing required content, D-40), and other refine
 * rejections (refine_failed). Linguistic correctness is scored separately.
 */
export type CallStatus = 'ok' | 'refusal' | 'provider_error' | 'schema_invalid' | 'content_incomplete' | 'refine_failed';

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
  /** Timeout used for this call (may be an evaluation-only override). */
  timeoutMs: number;
  /** The prompt's production timeout, kept for comparison with the measured latency. */
  productionTimeoutMs: number;
  status: CallStatus;
  errorKind: ProviderErrorKind | null;
  refineReason: string | null;
  warnings: readonly string[];
  usage: ProviderUsage | null;
  estimate: RequestEstimate;
  estimatedCostMicroUsd: number;
  chargedCostMicroUsd: number;
  /** `estimate` = usage unknown (or unpriceable); the heuristic estimate was charged. */
  accounting: 'actual' | 'estimate';
  latencyMs: number;
  /** Refined output when `status === 'ok'`. */
  output: unknown;
}>;

export type CallSpec<I, O, R = O> = Readonly<{
  callId: string;
  prompt: PromptDefinition<I, O, R>;
  input: I;
  model: string;
  variant: string;
  repetition: number;
  subject: string;
  language: string | null;
  /** Evaluation-only timeout override; production prompt settings are never changed. */
  timeoutMs?: number;
}>;

// Configuration or account problems: every further call would fail the same way.
const STOPPING_ERRORS: readonly ProviderErrorKind[] = ['insufficient_quota', 'auth', 'bad_request'];

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}

/**
 * One accounted provider call. Pre-call: price lookup (throws for unknown
 * models), heuristic cost estimate, budget authorization (throws EvalStop).
 * Post-call: charge actual cost, or the estimate when usage is unknown, and
 * stop the budget whenever accounting is uncertain.
 *
 * Once the provider has been called, this always returns a record: an
 * exception from the provider, the accounting, or `refine` is recorded (and
 * charged) instead of propagating, so a paid call is never lost from the report.
 */
export async function executeCall<I, O, R = O>(
  deps: Readonly<{ provider: LlmProvider; budget: EvalBudget }>,
  spec: CallSpec<I, O, R>,
): Promise<Readonly<{ record: CallRecord; value: R | null }>> {
  const { prompt } = spec;
  const price = priceForModel(spec.model);
  const modelInput = prompt.toModelInput(spec.input);
  const estimate = estimateRequest({ instructions: prompt.instructions, input: modelInput, schema: prompt.schema, maxOutputTokens: prompt.maxOutputTokens });
  const estimatedCost = estimatedCostMicroUsd(estimate, price);

  deps.budget.authorize(estimatedCost);
  const timeoutMs = spec.timeoutMs ?? prompt.timeoutMs;
  let result: ProviderResult<O>;
  try {
    result = await deps.provider.complete({
      model: spec.model,
      instructions: prompt.instructions,
      input: modelInput,
      schema: prompt.schema,
      schemaName: prompt.schemaName,
      maxOutputTokens: prompt.maxOutputTokens,
      timeoutMs,
    });
  }
  catch (error) {
    // The port promises not to throw; if it does, the request may have been billed.
    deps.budget.stop(`provider_exception:${errorName(error)}`);
    result = { kind: 'error', error: 'unknown', usage: null, latencyMs: 0, httpStatus: null };
  }

  let charged = estimatedCost;
  let accounting: CallRecord['accounting'] = 'estimate';
  if (result.usage) {
    try {
      charged = costMicroUsd(result.usage, price);
      accounting = 'actual';
    }
    catch (error) {
      deps.budget.stop(`accounting_error:${errorName(error)}`);
    }
  }
  deps.budget.settle(charged);
  if (accounting === 'estimate') deps.budget.stop('usage_unknown');
  else if (charged > estimatedCost) deps.budget.stop('actual_cost_exceeded_estimate');
  if (result.kind === 'error' && STOPPING_ERRORS.includes(result.error)) deps.budget.stop(`provider_${result.error}`);

  let status: CallStatus;
  let value: R | null = null;
  let refineReason: string | null = null;
  let warnings: readonly string[] = [];

  if (result.kind === 'error') status = 'provider_error';
  else if (result.kind === 'refusal') status = 'refusal';
  else {
    try {
      // Defense in depth: validate again even though the adapter already did.
      const parsed = prompt.schema.safeParse(result.output);
      if (!parsed.success) status = 'schema_invalid';
      else {
        const refined = prompt.refine(parsed.data, spec.input);
        warnings = refined.warnings;
        if (refined.ok) {
          status = 'ok';
          value = refined.value;
        }
        else {
          status = refined.category === 'incomplete' ? 'content_incomplete' : 'refine_failed';
          refineReason = refined.reason;
        }
      }
    }
    catch (error) {
      status = 'refine_failed';
      refineReason = `exception:${errorName(error)}`;
    }
  }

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
      timeoutMs,
      productionTimeoutMs: prompt.timeoutMs,
      status,
      errorKind: result.kind === 'error' ? result.error : null,
      refineReason,
      warnings,
      usage: result.usage,
      estimate,
      estimatedCostMicroUsd: estimatedCost,
      chargedCostMicroUsd: charged,
      accounting,
      latencyMs: result.latencyMs,
      output: value,
    },
  };
}
