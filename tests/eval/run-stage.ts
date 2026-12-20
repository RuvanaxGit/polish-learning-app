import { deriveDiscriminator } from '../../shared/dictionary/lexeme-identity';
import { normalize } from '../../server/core/shared/text';
import {
  DETAILS_V2_VERSIONS,
  detailsPromptFor,
  estimatedCostMicroUsd,
  estimateRequest,
  lookupPrompt,
  priceForModel,
  shortTranslationPrompt,
} from '../../server/core/modules/llm/index';
import type { LookupOutput, LookupRequest, PromptDefinition, ShortTranslationLexeme, ShortTranslationRequest } from '../../server/core/modules/llm/index';
import { createEvalBudget, EvalStop } from './budget';
import { executeCall } from './call';
import type { CallRecord } from './call';
import type { EvalConfig, StageName } from './config';
import { aggregateDetailsLayers, aggregateDetailsScores, checkContent, scoreDetails, viewOfV2 } from './details-scoring';
import type { DetailsContentRow, DetailsLayerMetrics, DetailsMetrics, DetailsScore, DetailsView } from './details-scoring';
import { SYSTEM_JOB } from './gateway';
import type { EvalGateway } from './gateway';
import { detailsExpectationFor } from './golden/details';
import { GOLDEN_SET_STATUS } from './golden/morphology';
import { aggregateLookupScores, latencyStats, modelChoiceGates, ratio, repeatStability, scoreLookup } from './scoring';
import type { Gate, ItemScore, LatencyStats, LookupMetrics, LookupOutcome, Ratio } from './scoring';
import { describeLexeme, planStage } from './stages';
import type { PlannedStep } from './stages';

/** Diagnostic lookup latency target (not a gate). */
export const LOOKUP_LATENCY_TARGET_MS = 4000;

export type TranslationRow = Readonly<{ subject: string; model: string; variant: string; language: string; lemma: string; pos: string; translation: string }>;

export type ModelVariantMetrics = Readonly<{
  model: string;
  variant: 'combined';
  /** Executed / planned lookup cases over all repetitions. */
  completeness: Ratio;
  metrics: LookupMetrics;
  stability: Ratio | null;
  /** Diagnostic: all lookup calls of this model. */
  latency: LatencyStats;
  /** Diagnostic: without the model's first (cold-cache) lookup call. */
  latencyWarm: LatencyStats;
  /** Cached input tokens / input tokens: shows prompt-caching effects on the comparison. */
  cacheReadShare: Ratio;
  /** Lookups slower than the production timeout (these time out through the gateway), out of all lookups. */
  overProductionTimeout: Ratio;
  gates: readonly Gate[];
}>;

export type StageReport = Readonly<{
  stage: StageName;
  startedAt: string;
  finishedAt: string;
  goldenSetStatus: string;
  promptVersions: Readonly<Record<string, string>>;
  fastModels: readonly string[];
  detailModels: readonly string[];
  /** How calls were made: always through the gateway; `live` = OpenAI, `fake`/`stub` = offline. */
  provider: EvalGateway['providerKind'];
  capMicroUsd: number;
  /** Production prompt timeouts, used unchanged by the gateway. */
  timeouts: Readonly<{ lookupMs: number; detailsMs: number }>;
  /** Sum of every planned call's pre-call estimate; the run starts only if it fits the cap. */
  plannedEstimateMicroUsd: number;
  spentMicroUsd: number;
  stopReason: string | null;
  /** Set when an unexpected exception ended the run; completed calls are still reported. */
  abortReason: string | null;
  plannedSteps: number;
  skippedSteps: number;
  records: readonly CallRecord[];
  scores: readonly Readonly<{ model: string; variant: 'combined'; repetition: number; score: ItemScore }>[];
  lookupMetrics: readonly ModelVariantMetrics[];
  /** Layer 2 (content completeness) per details call, golden or not. */
  detailsContent: readonly DetailsContentRow[];
  /** Per detail model: schema validity, content completeness, latency against the PRD target. */
  detailsLayers: readonly DetailsLayerMetrics[];
  detailsScores: readonly DetailsScore[];
  detailsMetrics: readonly DetailsMetrics[];
  translationRows: readonly TranslationRow[];
  detailsRows: readonly DetailsRow[];
}>;

/** One row per example sentence (or one row for a meaning without examples), for manual review of details meanings. */
export type DetailsRow = Readonly<{ lexeme: string; model: string; meaning: number; translation: string; register: string; explanation: string; examplePl: string; exampleTranslation: string }>;

function estimateCall<I, O, R>(prompt: PromptDefinition<I, O, R>, input: I, model: string): number {
  const estimate = estimateRequest({ instructions: prompt.instructions, input: prompt.toModelInput(input), schema: prompt.schema, maxOutputTokens: prompt.maxOutputTokens });
  return estimatedCostMicroUsd(estimate, priceForModel(model));
}

/**
 * The gateway request of a lookup step. `morphRevision` is a cache-only field
 * (part of the cache key, not of the model payload, plan R2-3): each
 * repetition gets its own key, so it is a fresh provider call, not a cache hit.
 */
function lookupRequest(step: Extract<PlannedStep, { type: 'lookup' }>): LookupRequest {
  return { key: normalize(step.item.input).key, language: step.language, morphRevision: step.repetition - 1 };
}

function translationRequest(lexemes: readonly ShortTranslationLexeme[], language: PlannedStep['language']): ShortTranslationRequest {
  return { lexemes: lexemes.map(lexeme => ({ ...lexeme, revision: 0 })), language };
}

/**
 * Pre-call estimate of the whole plan (input heuristic at the most expensive
 * input-side rate, output at its limit), computed exactly as the gateway
 * estimates each reservation. There are no retries, so this covers every
 * planned call.
 */
export function estimatePlanCostMicroUsd(plan: readonly PlannedStep[]): number {
  return plan.reduce((total, step) => {
    switch (step.type) {
      case 'lookup':
        return total + estimateCall(lookupPrompt, lookupRequest(step), step.model);
      case 'translation':
        return total + estimateCall(shortTranslationPrompt, translationRequest(step.lexemes, step.language), step.model);
      case 'details':
        return total + estimateCall(detailsPromptFor(step.lexeme.pos), { ...step.lexeme, language: step.language }, step.model);
    }
  }, 0);
}

function toOutcome(value: LookupOutput | null): LookupOutcome {
  if (value === null) {
    return { ok: false, isPolish: false, suggestion: null, analyses: [] };
  }
  return {
    ok: true,
    isPolish: value.isPolish,
    suggestion: value.suggestion,
    analyses: value.analyses.map(analysis => ({
      lemma: analysis.lemma,
      pos: analysis.pos,
      discriminator: deriveDiscriminator(analysis) ?? '',
      tags: analysis.tags,
    })),
  };
}

export type StageDeps = Readonly<{ gateway: EvalGateway; now?: () => Date }>;

type CaseKey = `${string}|combined|${number}`;

/** Planned lookup cases per model and repetition (the completeness denominator). */
function plannedCases(plan: readonly PlannedStep[]): Map<CaseKey, number> {
  const cases = new Map<CaseKey, number>();
  for (const step of plan) {
    if (step.type !== 'lookup') {
      continue;
    }
    const key: CaseKey = `${step.model}|combined|${step.repetition}`;
    cases.set(key, (cases.get(key) ?? 0) + 1);
  }
  return cases;
}

/**
 * Runs one evaluation stage sequentially, every call through the gateway as a
 * system job. Fails closed: unknown model prices abort before the first call;
 * an EvalStop (cap reached, unknown usage, cost above estimate, account/config
 * errors, a gateway refusal) skips every remaining step. An unexpected
 * exception also ends the run, but the report keeps every completed call and
 * its charged cost (`abortReason` says why it ended).
 */
export async function runStage(
  stage: StageName,
  config: Pick<EvalConfig, 'fastModels' | 'detailModels' | 'capMicroUsd'> & Readonly<{ detailsLexemes?: readonly string[] }>,
  deps: StageDeps,
): Promise<StageReport> {
  const now = deps.now ?? (() => new Date());
  const startedAt = now().toISOString();
  const plan = planStage(stage, config);
  for (const model of new Set(plan.map(step => step.model))) {
    priceForModel(model);
  }
  const plannedEstimateMicroUsd = estimatePlanCostMicroUsd(plan);

  const budget = createEvalBudget(config.capMicroUsd);
  const callDeps = { gateway: deps.gateway, budget };
  const records: CallRecord[] = [];
  const scores: { model: string; variant: 'combined'; repetition: number; score: ItemScore }[] = [];
  const detailsScores: DetailsScore[] = [];
  const detailsContent: DetailsContentRow[] = [];
  const translationRows: TranslationRow[] = [];
  const detailsRows: DetailsRow[] = [];
  let skippedSteps = 0;
  let abortReason: string | null = null;
  // Fail closed before the first call: the whole plan must fit the cap, so a
  // run is never planned to end half-way for budget reasons.
  if (plannedEstimateMicroUsd > config.capMicroUsd) {
    budget.stop('plan_exceeds_cap');
    skippedSteps = plan.length;
  }

  async function runStep(step: PlannedStep, index: number): Promise<void> {
    const callId = (suffix: string) => `${stage}-${String(index).padStart(3, '0')}-${suffix}`;

    if (step.type === 'lookup') {
      const input = lookupRequest(step);
      const { record, value } = await executeCall(callDeps, {
        callId: callId(`lookup-${step.item.id}-r${step.repetition}`),
        prompt: lookupPrompt,
        input,
        model: step.model,
        variant: 'combined',
        repetition: step.repetition,
        subject: step.item.id,
        language: step.language,
        run: llm => llm.lookup(input, SYSTEM_JOB),
      });
      records.push(record);
      scores.push({ model: step.model, variant: 'combined', repetition: step.repetition, score: scoreLookup(step.item, toOutcome(value)) });
      for (const analysis of value?.analyses ?? []) {
        translationRows.push({ subject: step.item.id, model: step.model, variant: 'combined', language: step.language, lemma: analysis.lemma, pos: analysis.pos, translation: analysis.shortTranslation });
      }
      return;
    }

    if (step.type === 'translation') {
      const input = translationRequest(step.lexemes, step.language);
      const { record, value } = await executeCall(callDeps, {
        callId: callId(`translation-${step.language}-${step.subject}`),
        prompt: shortTranslationPrompt,
        input,
        model: step.model,
        variant: 'translation',
        repetition: 1,
        subject: step.subject,
        language: step.language,
        run: llm => llm.shortTranslation(input, SYSTEM_JOB),
      });
      records.push(record);
      for (const item of value?.items ?? []) {
        const lexeme = step.lexemes[item.index];
        if (lexeme) {
          translationRows.push({ subject: step.subject, model: step.model, variant: 'translation', language: step.language, lemma: lexeme.lemma, pos: lexeme.pos, translation: item.shortTranslation });
        }
      }
      return;
    }

    const input = { ...step.lexeme, language: step.language };
    const { record, value } = await executeCall(callDeps, {
      callId: callId(`details-${step.lexeme.lemma}`),
      prompt: detailsPromptFor(step.lexeme.pos),
      input,
      model: step.model,
      variant: 'details-v2',
      repetition: 1,
      subject: describeLexeme(step.lexeme),
      language: step.language,
      run: llm => llm.details(input, SYSTEM_JOB),
    });
    const view: DetailsView | null = value === null ? null : viewOfV2(value, step.lexeme);
    records.push(record);
    detailsContent.push({ subject: record.subject, model: step.model, status: record.status, content: view === null ? null : checkContent(step.lexeme, view) });
    const expectation = detailsExpectationFor(step.lexeme);
    if (expectation) {
      detailsScores.push(scoreDetails(expectation, step.model, view));
    }
    recordDetailsRows(step.lexeme.lemma, step.model, view);
  }

  function recordDetailsRows(lexeme: string, model: string, view: DetailsView | null): void {
    view?.meanings.forEach((meaning, index) => {
      const base = { lexeme, model, meaning: index + 1, translation: meaning.translation, register: meaning.register ?? '', explanation: meaning.explanation ?? '' };
      // A meaning without examples still gets a row, so reviewers see the gap.
      if (meaning.examples.length === 0) {
        detailsRows.push({ ...base, examplePl: '', exampleTranslation: '' });
      }
      for (const example of meaning.examples) {
        detailsRows.push({ ...base, examplePl: example.pl, exampleTranslation: example.translation });
      }
    });
  }

  for (const [index, step] of plan.entries()) {
    if (budget.stopReason() === 'plan_exceeds_cap') {
      break;
    }
    try {
      await runStep(step, index);
    }
    catch (error) {
      if (!(error instanceof EvalStop)) {
        abortReason = `unexpected_error:${error instanceof Error ? error.name : 'unknown'}`;
        budget.stop(abortReason);
      }
      skippedSteps = plan.length - index;
      break;
    }
    // A stop recorded by the call itself (unknown usage, refusal, account error) ends the run here.
    if (budget.stopReason() !== null) {
      skippedSteps = plan.length - index - 1;
      break;
    }
  }

  return {
    stage,
    startedAt,
    finishedAt: now().toISOString(),
    goldenSetStatus: GOLDEN_SET_STATUS,
    promptVersions: {
      lookup: lookupPrompt.version,
      shortTranslation: shortTranslationPrompt.version,
      ...Object.fromEntries(Object.entries(DETAILS_V2_VERSIONS).map(([variant, version]) => [`details_${variant}`, version])),
    },
    fastModels: config.fastModels,
    detailModels: config.detailModels,
    provider: deps.gateway.providerKind,
    capMicroUsd: budget.capMicroUsd,
    timeouts: { lookupMs: lookupPrompt.timeoutMs, detailsMs: detailsPromptFor('noun').timeoutMs },
    plannedEstimateMicroUsd,
    spentMicroUsd: budget.spentMicroUsd(),
    stopReason: budget.stopReason(),
    abortReason,
    plannedSteps: plan.length,
    skippedSteps,
    records,
    scores,
    lookupMetrics: summarize(scores, records, plannedCases(plan)),
    detailsContent,
    detailsLayers: aggregateDetailsLayers(detailsContent, records),
    detailsScores,
    detailsMetrics: aggregateDetailsScores(detailsScores),
    translationRows,
    detailsRows,
  };
}

function summarize(
  scores: readonly Readonly<{ model: string; variant: 'combined'; repetition: number; score: ItemScore }>[],
  records: readonly CallRecord[],
  planned: ReadonlyMap<CaseKey, number>,
): ModelVariantMetrics[] {
  // Groups come from the plan, so a model that never ran still appears (and fails).
  const models = [...new Set([...planned.keys()].map(key => key.split('|')[0] ?? ''))];

  return models.map((model) => {
    const group = scores.filter(entry => entry.model === model);
    const plannedRepetitions = [...planned.keys()]
      .filter(key => key.startsWith(`${model}|combined|`))
      .map(key => Number(key.split('|')[2]))
      .sort((a, b) => a - b);
    const expected = plannedRepetitions.reduce((total, repetition) => total + (planned.get(`${model}|combined|${repetition}`) ?? 0), 0);
    const completeness = ratio(group.length, expected);
    const repetitions = plannedRepetitions.map(repetition => group.filter(entry => entry.repetition === repetition).map(entry => entry.score));
    // Accuracy metrics use the first repetition, so repetitions don't double-weight items.
    const metrics = aggregateLookupScores(repetitions[0] ?? []);
    const allLookups = records.filter(record => record.feature === 'lookup' && record.model === model);
    const overProductionTimeout = ratio(allLookups.filter(record => record.latencyMs > record.productionTimeoutMs || record.errorKind === 'timeout').length, allLookups.length);
    const lookupRecords = allLookups.filter(record => record.status !== 'provider_error');
    const latencies = lookupRecords.map(record => record.latencyMs);
    const inputTokens = lookupRecords.reduce((total, record) => total + (record.usage?.inputTokens ?? 0), 0);
    const cachedTokens = lookupRecords.reduce((total, record) => total + (record.usage?.cachedInputTokens ?? 0), 0);
    return {
      model,
      variant: 'combined' as const,
      completeness,
      metrics,
      stability: repetitions.length > 1 ? repeatStability(repetitions) : null,
      latency: latencyStats(latencies, LOOKUP_LATENCY_TARGET_MS),
      latencyWarm: latencyStats(latencies.slice(1), LOOKUP_LATENCY_TARGET_MS),
      cacheReadShare: ratio(cachedTokens, inputTokens),
      overProductionTimeout,
      gates: modelChoiceGates(metrics, completeness),
    };
  });
}
