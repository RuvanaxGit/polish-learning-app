import { deriveDiscriminator } from '../../shared/dictionary/lexeme-identity';
import { normalize } from '../../server/core/shared/text';
import {
  DETAILS_V2_VERSIONS,
  detailsPrompt,
  detailsPromptFor,
  estimatedCostMicroUsd,
  estimateRequest,
  lookupAnalysisOnlyPrompt,
  lookupPrompt,
  priceForModel,
  shortTranslationPrompt,
} from '../../server/core/modules/llm/index';
import type { LlmProvider, LookupAnalysisOnlyOutput, PromptDefinition, ShortTranslationLexeme } from '../../server/core/modules/llm/index';
import { createEvalBudget, EvalStop } from './budget';
import { executeCall } from './call';
import type { CallRecord } from './call';
import { EVAL_DETAILS_TIMEOUT_MS, EVAL_LOOKUP_TIMEOUT_MS } from './config';
import type { DetailsGeneration, EvalConfig, StageName } from './config';
import { aggregateDetailsLayers, aggregateDetailsScores, checkContent, scoreDetails, viewOfV1, viewOfV2 } from './details-scoring';
import type { DetailsContentRow, DetailsLayerMetrics, DetailsMetrics, DetailsScore, DetailsView } from './details-scoring';
import { detailsExpectationFor } from './golden/details';
import { GOLDEN_SET_STATUS } from './golden/morphology';
import { aggregateLookupScores, latencyStats, modelChoiceGates, ratio, repeatStability, scoreLookup } from './scoring';
import type { Gate, ItemScore, LatencyStats, LookupMetrics, LookupOutcome, Ratio } from './scoring';
import { describeLexeme, planStage, preferredLexemes } from './stages';
import type { PlannedStep } from './stages';

/** Diagnostic lookup latency target (not a gate). */
export const LOOKUP_LATENCY_TARGET_MS = 4000;

export type TranslationRow = Readonly<{ subject: string; model: string; variant: string; language: string; lemma: string; pos: string; translation: string }>;

export type ModelVariantMetrics = Readonly<{
  model: string;
  variant: 'combined' | 'split';
  /** Executed / planned lookup cases over all repetitions. */
  completeness: Ratio;
  metrics: LookupMetrics;
  stability: Ratio | null;
  /** Diagnostic: all lookup calls of this model/variant. */
  latency: LatencyStats;
  /** Diagnostic: without the model's first (cold-cache) lookup call. */
  latencyWarm: LatencyStats;
  /** Cached input tokens / input tokens: shows prompt-caching effects on the comparison. */
  cacheReadShare: Ratio;
  /** Lookups slower than the production timeout (including evaluation timeouts), out of all lookups. */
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
  capMicroUsd: number;
  /** Lookup timeouts: the evaluation-only value used, and the unchanged production value. */
  lookupTimeouts: Readonly<{ evaluationMs: number; productionMs: number }>;
  /** Sum of every planned call's pre-call estimate; the run starts only if it fits the cap. */
  plannedEstimateMicroUsd: number;
  spentMicroUsd: number;
  stopReason: string | null;
  /** Set when an unexpected exception ended the run; completed calls are still reported. */
  abortReason: string | null;
  plannedSteps: number;
  skippedSteps: number;
  records: readonly CallRecord[];
  scores: readonly Readonly<{ model: string; variant: 'combined' | 'split'; repetition: number; score: ItemScore }>[];
  lookupMetrics: readonly ModelVariantMetrics[];
  /** Details prompt generation used by every details call of this run. */
  detailsGeneration: DetailsGeneration;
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

function estimateCall<I, O>(prompt: PromptDefinition<I, O>, input: I, model: string): number {
  const estimate = estimateRequest({ instructions: prompt.instructions, input: prompt.toModelInput(input), schema: prompt.schema, maxOutputTokens: prompt.maxOutputTokens });
  return estimatedCostMicroUsd(estimate, priceForModel(model));
}

/**
 * Pre-call estimate of the whole plan (input heuristic at the most expensive
 * input-side rate, output at its limit). Split steps include their follow-up
 * translation call, estimated from the golden lexemes. There are no retries,
 * so this covers every planned call.
 */
export function estimatePlanCostMicroUsd(plan: readonly PlannedStep[], detailsGeneration: DetailsGeneration = 'v2'): number {
  return plan.reduce((total, step) => {
    switch (step.type) {
      case 'lookup':
        return total + estimateCall(lookupPrompt, { key: normalize(step.item.input).key, language: step.language }, step.model);
      case 'split': {
        const analysis = estimateCall(lookupAnalysisOnlyPrompt, { key: normalize(step.item.input).key }, step.model);
        const lexemes = preferredLexemes(step.item);
        const translation = lexemes.length > 0 ? estimateCall(shortTranslationPrompt, { lexemes, language: step.language }, step.model) : 0;
        return total + analysis + translation;
      }
      case 'translation':
        return total + estimateCall(shortTranslationPrompt, { lexemes: step.lexemes, language: step.language }, step.model);
      case 'details': {
        const input = { ...step.lexeme, language: step.language };
        return total + (detailsGeneration === 'v1' ? estimateCall(detailsPrompt, input, step.model) : estimateCall(detailsPromptFor(step.lexeme.pos), input, step.model));
      }
    }
  }, 0);
}

// The analysis-only output is the shape both lookup variants share.
type Outputs = LookupAnalysisOnlyOutput;

function toOutcome(value: Outputs | null): LookupOutcome {
  if (value === null) return { ok: false, isPolish: false, suggestion: null, analyses: [] };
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

function distinctLexemes(analyses: Outputs['analyses']): ShortTranslationLexeme[] {
  const seen = new Map<string, ShortTranslationLexeme>();
  for (const analysis of analyses) {
    const lexeme = { lemma: analysis.lemma, pos: analysis.pos, discriminator: deriveDiscriminator(analysis) ?? '' };
    seen.set(`${normalize(lexeme.lemma).key}|${lexeme.pos}|${lexeme.discriminator}`, lexeme);
  }
  return [...seen.values()];
}

export type StageDeps = Readonly<{ provider: LlmProvider; now?: () => Date }>;

type CaseKey = `${string}|${'combined' | 'split'}|${number}`;

/** Planned lookup cases per model, variant, and repetition (the completeness denominator). */
function plannedCases(plan: readonly PlannedStep[]): Map<CaseKey, number> {
  const cases = new Map<CaseKey, number>();
  for (const step of plan) {
    if (step.type !== 'lookup' && step.type !== 'split') continue;
    const key: CaseKey = step.type === 'lookup' ? `${step.model}|combined|${step.repetition}` : `${step.model}|split|1`;
    cases.set(key, (cases.get(key) ?? 0) + 1);
  }
  return cases;
}

/**
 * Runs one evaluation stage sequentially. Fails closed: unknown model prices
 * abort before the first call; an EvalStop (cap reached, unknown usage, cost
 * above estimate, account/config errors) skips every remaining step. An
 * unexpected exception also ends the run, but the report keeps every
 * completed call and its charged cost (`abortReason` says why it ended).
 */
export async function runStage(
  stage: StageName,
  config: Pick<EvalConfig, 'fastModels' | 'detailModels' | 'capMicroUsd'> & Readonly<{ lookupTimeoutMs?: number; detailsGeneration?: DetailsGeneration; detailsLexemes?: readonly string[] }>,
  deps: StageDeps,
): Promise<StageReport> {
  const lookupTimeoutMs = config.lookupTimeoutMs ?? EVAL_LOOKUP_TIMEOUT_MS;
  // Only the details-only stage overrides the details timeout; other stages keep the production value.
  const detailsTimeoutMs = stage === 'details' ? EVAL_DETAILS_TIMEOUT_MS : undefined;
  const now = deps.now ?? (() => new Date());
  const startedAt = now().toISOString();
  const detailsGeneration = config.detailsGeneration ?? 'v2';
  const plan = planStage(stage, { ...config, detailsGeneration });
  for (const model of new Set(plan.map(step => step.model))) priceForModel(model);
  const plannedEstimateMicroUsd = estimatePlanCostMicroUsd(plan, detailsGeneration);

  const budget = createEvalBudget(config.capMicroUsd);
  const callDeps = { provider: deps.provider, budget };
  const records: CallRecord[] = [];
  const scores: { model: string; variant: 'combined' | 'split'; repetition: number; score: ItemScore }[] = [];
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
      const { record, value } = await executeCall(callDeps, {
        callId: callId(`lookup-${step.item.id}-r${step.repetition}`),
        prompt: lookupPrompt,
        input: { key: normalize(step.item.input).key, language: step.language },
        model: step.model,
        variant: 'combined',
        repetition: step.repetition,
        subject: step.item.id,
        language: step.language,
        timeoutMs: lookupTimeoutMs,
      });
      records.push(record);
      scores.push({ model: step.model, variant: 'combined', repetition: step.repetition, score: scoreLookup(step.item, toOutcome(value)) });
      for (const analysis of value?.analyses ?? []) {
        translationRows.push({ subject: step.item.id, model: step.model, variant: 'combined', language: step.language, lemma: analysis.lemma, pos: analysis.pos, translation: analysis.shortTranslation });
      }
      return;
    }

    if (step.type === 'split') {
      const analysis = await executeCall(callDeps, {
        callId: callId(`split-analysis-${step.item.id}`),
        prompt: lookupAnalysisOnlyPrompt,
        input: { key: normalize(step.item.input).key },
        model: step.model,
        variant: 'split',
        repetition: 1,
        subject: step.item.id,
        language: null,
        timeoutMs: lookupTimeoutMs,
      });
      records.push(analysis.record);
      scores.push({ model: step.model, variant: 'split', repetition: 1, score: scoreLookup(step.item, toOutcome(analysis.value)) });
      const lexemes = distinctLexemes(analysis.value?.analyses ?? []);
      if (lexemes.length === 0) return;
      await runTranslation({ model: step.model, subject: step.item.id, lexemes, language: step.language }, callId(`split-translation-${step.item.id}`), 'split');
      return;
    }

    if (step.type === 'translation') {
      await runTranslation(step, callId(`translation-${step.language}-${step.subject}`), 'translation');
      return;
    }

    const spec = {
      callId: callId(`details-${step.lexeme.lemma}`),
      input: { ...step.lexeme, language: step.language },
      model: step.model,
      variant: `details-${detailsGeneration}`,
      repetition: 1,
      subject: describeLexeme(step.lexeme),
      language: step.language,
      ...(detailsTimeoutMs === undefined ? {} : { timeoutMs: detailsTimeoutMs }),
    };
    let record: CallRecord;
    let view: DetailsView | null;
    if (detailsGeneration === 'v1') {
      const result = await executeCall(callDeps, { ...spec, prompt: detailsPrompt });
      record = result.record;
      view = result.value === null ? null : viewOfV1(result.value);
    }
    else {
      const result = await executeCall(callDeps, { ...spec, prompt: detailsPromptFor(step.lexeme.pos) });
      record = result.record;
      view = result.value === null ? null : viewOfV2(result.value, step.lexeme);
    }
    records.push(record);
    detailsContent.push({ subject: record.subject, model: step.model, status: record.status, content: view === null ? null : checkContent(step.lexeme, view) });
    const expectation = detailsExpectationFor(step.lexeme);
    if (expectation) detailsScores.push(scoreDetails(expectation, step.model, view));
    recordDetailsRows(step.lexeme.lemma, step.model, view);
  }

  function recordDetailsRows(lexeme: string, model: string, view: DetailsView | null): void {
    view?.meanings.forEach((meaning, index) => {
      const base = { lexeme, model, meaning: index + 1, translation: meaning.translation, register: meaning.register ?? '', explanation: meaning.explanation ?? '' };
      // A meaning without examples still gets a row, so reviewers see the gap (v1 hid it).
      if (meaning.examples.length === 0) detailsRows.push({ ...base, examplePl: '', exampleTranslation: '' });
      for (const example of meaning.examples) detailsRows.push({ ...base, examplePl: example.pl, exampleTranslation: example.translation });
    });
  }

  async function runTranslation(
    step: Readonly<{ model: string; subject: string; lexemes: readonly ShortTranslationLexeme[]; language: PlannedStep['language'] }>,
    id: string,
    variant: string,
  ): Promise<void> {
    const { record, value } = await executeCall(callDeps, {
      callId: id,
      prompt: shortTranslationPrompt,
      input: { lexemes: step.lexemes, language: step.language },
      model: step.model,
      variant,
      repetition: 1,
      subject: step.subject,
      language: step.language,
    });
    records.push(record);
    for (const item of value?.items ?? []) {
      const lexeme = step.lexemes[item.index];
      if (lexeme) translationRows.push({ subject: step.subject, model: step.model, variant, language: step.language, lemma: lexeme.lemma, pos: lexeme.pos, translation: item.shortTranslation });
    }
  }

  for (const [index, step] of plan.entries()) {
    if (budget.stopReason() === 'plan_exceeds_cap') break;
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
  }

  return {
    stage,
    startedAt,
    finishedAt: now().toISOString(),
    goldenSetStatus: GOLDEN_SET_STATUS,
    promptVersions: {
      lookup: lookupPrompt.version,
      lookupAnalysisOnly: lookupAnalysisOnlyPrompt.version,
      shortTranslation: shortTranslationPrompt.version,
      ...(detailsGeneration === 'v1'
        ? { details: detailsPrompt.version }
        : Object.fromEntries(Object.entries(DETAILS_V2_VERSIONS).map(([variant, version]) => [`details_${variant}`, version]))),
    },
    fastModels: config.fastModels,
    detailModels: config.detailModels,
    capMicroUsd: budget.capMicroUsd,
    lookupTimeouts: { evaluationMs: lookupTimeoutMs, productionMs: lookupPrompt.timeoutMs },
    plannedEstimateMicroUsd,
    spentMicroUsd: budget.spentMicroUsd(),
    stopReason: budget.stopReason(),
    abortReason,
    plannedSteps: plan.length,
    skippedSteps,
    records,
    scores,
    lookupMetrics: summarize(scores, records, plannedCases(plan)),
    detailsGeneration,
    detailsContent,
    detailsLayers: aggregateDetailsLayers(detailsContent, records),
    detailsScores,
    detailsMetrics: aggregateDetailsScores(detailsScores),
    translationRows,
    detailsRows,
  };
}

function summarize(
  scores: readonly Readonly<{ model: string; variant: 'combined' | 'split'; repetition: number; score: ItemScore }>[],
  records: readonly CallRecord[],
  planned: ReadonlyMap<CaseKey, number>,
): ModelVariantMetrics[] {
  // Groups come from the plan, so a model/variant that never ran still appears (and fails).
  const groups = new Map<string, { model: string; variant: 'combined' | 'split' }>();
  for (const key of planned.keys()) {
    const [model = '', variant] = key.split('|');
    if (variant === 'combined' || variant === 'split') groups.set(`${model}|${variant}`, { model, variant });
  }

  return [...groups.values()].map(({ model, variant }) => {
    const group = scores.filter(entry => entry.model === model && entry.variant === variant);
    const plannedRepetitions = [...planned.keys()]
      .filter(key => key.startsWith(`${model}|${variant}|`))
      .map(key => Number(key.split('|')[2]))
      .sort((a, b) => a - b);
    const expected = plannedRepetitions.reduce((total, repetition) => total + (planned.get(`${model}|${variant}|${repetition}`) ?? 0), 0);
    const completeness = ratio(group.length, expected);
    const repetitions = plannedRepetitions.map(repetition => group.filter(entry => entry.repetition === repetition).map(entry => entry.score));
    // Accuracy metrics use the first repetition, so repetitions don't double-weight items.
    const metrics = aggregateLookupScores(repetitions[0] ?? []);
    const allLookups = records.filter(record => record.feature === 'lookup' && record.model === model && record.variant === variant);
    const overProductionTimeout = ratio(allLookups.filter(record => record.latencyMs > record.productionTimeoutMs).length, allLookups.length);
    const lookupRecords = allLookups.filter(record => record.status !== 'provider_error');
    const latencies = lookupRecords.map(record => record.latencyMs);
    const inputTokens = lookupRecords.reduce((total, record) => total + (record.usage?.inputTokens ?? 0), 0);
    const cachedTokens = lookupRecords.reduce((total, record) => total + (record.usage?.cachedInputTokens ?? 0), 0);
    return {
      model,
      variant,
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
