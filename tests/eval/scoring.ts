import { tagCategories } from '../../shared/contracts/dictionary';
import type { Discriminator, GrammaticalTags, PartOfSpeech } from '../../shared/contracts/dictionary';
import { normalize } from '../../server/core/shared/text';
import type { GoldenItem, GoldenReading, GoldenTier, TagSpec } from './golden/morphology';

export type AnalysisForScoring = Readonly<{
  lemma: string;
  pos: PartOfSpeech;
  discriminator: Discriminator;
  tags: GrammaticalTags;
}>;

/** `ok: false` = provider error, schema-invalid, or refine-rejected output. */
export type LookupOutcome = Readonly<{
  ok: boolean;
  isPolish: boolean;
  suggestion: string | null;
  analyses: readonly AnalysisForScoring[];
}>;

export type ConventionCheck = Readonly<{ check: string; passed: boolean }>;

export type ItemScore = Readonly<{
  itemId: string;
  tier: GoldenTier;
  ok: boolean;
  requiredTotal: number;
  requiredMatched: number;
  /** Required readings that specify tags. A missing reading counts here and is never correct. */
  tagReadingsTotal: number;
  /** ...of which an analysis was found (coverage). */
  tagReadingsFound: number;
  /** ...of which every matching analysis has acceptable tags (correctness). */
  tagReadingsCorrect: number;
  /**
   * Golden readings: each listed tag combination of a required reading, or the
   * lexeme itself when no tags are listed. Found = some analysis produces it.
   */
  goldenReadingsTotal: number;
  goldenReadingsFound: number;
  /** Returned analyses, and those supported by a listed reading (lemma, POS, and tags if specified). */
  analysesReturned: number;
  analysesSupported: number;
  /** Tier `negative`: rejected as not Polish? Otherwise null. */
  negativeCorrect: boolean | null;
  /** Required suggestion produced? Null when not scored. */
  suggestionCorrect: boolean | null;
  conventions: readonly ConventionCheck[];
  /**
   * Analyses whose lemma matches no listed reading. They lower reading
   * precision and are listed for manual review (the golden set may be incomplete).
   */
  extras: readonly AnalysisForScoring[];
  /** Analyses with a lemma confirmed not to exist (golden `invalidLemmas`): linguistic errors. */
  invalidAnalyses: readonly AnalysisForScoring[];
  /** Sorted lexeme identities, for repeat-run stability. */
  identityKeys: readonly string[];
}>;

const key = (text: string) => normalize(text).key;

function matchesReading(reading: GoldenReading, analysis: AnalysisForScoring): boolean {
  return reading.pos.includes(analysis.pos) && reading.lemmas.some(lemma => key(lemma) === key(analysis.lemma));
}

function fitsTagSpec(spec: TagSpec, tags: GrammaticalTags): boolean {
  return tagCategories.every(category => spec[category] === undefined || spec[category] === tags[category]);
}

type TagEntry = NonNullable<GoldenReading['tags']>[number];

/** An entry is one golden reading: a spec, or a group of alternative specs for the same reading. */
function fitsEntry(entry: TagEntry, tags: GrammaticalTags): boolean {
  const alternatives: readonly TagSpec[] = Array.isArray(entry) ? entry : [entry];
  return alternatives.some(spec => fitsTagSpec(spec, tags));
}

function supportsAnalysis(reading: GoldenReading, analysis: AnalysisForScoring): boolean {
  return matchesReading(reading, analysis) && (!reading.tags || reading.tags.some(entry => fitsEntry(entry, analysis.tags)));
}

function identityKey(analysis: AnalysisForScoring): string {
  return `${key(analysis.lemma)}|${analysis.pos}|${analysis.discriminator}`;
}

export function scoreLookup(item: GoldenItem, outcome: LookupOutcome): ItemScore {
  const required = item.required ?? [];
  const optional = item.optional ?? [];
  // A failed call is scored as a miss on everything it should have shown (fail-closed).
  const analyses = outcome.ok ? outcome.analyses : [];
  const conventions: ConventionCheck[] = [];

  let requiredMatched = 0;
  let tagReadingsTotal = 0;
  let tagReadingsFound = 0;
  let tagReadingsCorrect = 0;
  let goldenReadingsTotal = 0;
  let goldenReadingsFound = 0;

  for (const reading of required) {
    const matching = analyses.filter(analysis => matchesReading(reading, analysis));
    if (matching.length > 0) {
      requiredMatched += 1;
    }

    const entries: readonly TagEntry[] = reading.tags ?? [{}];
    goldenReadingsTotal += entries.length;
    goldenReadingsFound += entries.filter(entry => matching.some(analysis => fitsEntry(entry, analysis.tags))).length;

    // Scored per required reading, so a missing reading lowers accuracy
    // instead of dropping out of the denominator.
    if (reading.tags) {
      const specs = reading.tags;
      tagReadingsTotal += 1;
      if (matching.length > 0) {
        tagReadingsFound += 1;
        if (matching.every(analysis => specs.some(entry => fitsEntry(entry, analysis.tags)))) {
          tagReadingsCorrect += 1;
        }
      }
    }
    if (item.tier === 'C') {
      conventions.push({ check: 'reading_present', passed: matching.length > 0 });
    }
    const preferred = (reading.preferredLemmas ?? reading.lemmas.slice(0, 1)).map(key);
    if (reading.lemmas.length > 1 && preferred.length > 0) {
      conventions.push({ check: 'preferred_lemma', passed: matching.some(analysis => preferred.includes(key(analysis.lemma))) });
    }
    if (reading.discriminators && matching.length > 0) {
      const accepted = reading.discriminators;
      conventions.push({ check: 'discriminator', passed: matching.every(analysis => accepted.includes(analysis.discriminator)) });
    }
  }

  if (item.singleLexeme) {
    conventions.push({ check: 'single_lexeme', passed: new Set(analyses.map(identityKey)).size === 1 });
  }
  if (item.forbiddenLemmas) {
    const forbidden = item.forbiddenLemmas.map(key);
    conventions.push({ check: 'forbidden_lemma_absent', passed: outcome.ok && !analyses.some(analysis => forbidden.includes(key(analysis.lemma))) });
  }
  if (required.length > 0 && item.suggestion === undefined) {
    conventions.push({ check: 'no_suggestion_for_valid_word', passed: outcome.ok && outcome.suggestion === null });
  }

  let suggestionCorrect: boolean | null = null;
  if (item.suggestion?.mode === 'required') {
    const accepted = item.suggestion.accepted.map(key);
    suggestionCorrect = outcome.ok && outcome.suggestion !== null && accepted.includes(key(outcome.suggestion));
  }

  const negativeCorrect = item.tier === 'negative' ? outcome.ok && (!outcome.isPolish || outcome.analyses.length === 0) : null;
  const listed = [...required, ...optional];
  const invalidLemmas = (item.invalidLemmas ?? []).map(entry => key(entry.lemma));
  const isInvalid = (analysis: AnalysisForScoring) => invalidLemmas.includes(key(analysis.lemma));
  const invalidAnalyses = analyses.filter(isInvalid);
  const extras = analyses.filter(analysis => !isInvalid(analysis) && !listed.some(reading => matchesReading(reading, analysis)));
  const analysesSupported = analyses.filter(analysis => listed.some(reading => supportsAnalysis(reading, analysis))).length;

  return {
    itemId: item.id,
    tier: item.tier,
    ok: outcome.ok,
    requiredTotal: required.length,
    requiredMatched,
    tagReadingsTotal,
    tagReadingsFound,
    tagReadingsCorrect,
    goldenReadingsTotal,
    goldenReadingsFound,
    analysesReturned: analyses.length,
    analysesSupported,
    negativeCorrect,
    suggestionCorrect,
    conventions,
    extras,
    invalidAnalyses,
    identityKeys: [...new Set(analyses.map(identityKey))].sort(),
  };
}

export type Ratio = Readonly<{ numerator: number; denominator: number; value: number | null }>;

export function ratio(numerator: number, denominator: number): Ratio {
  return { numerator, denominator, value: denominator === 0 ? null : numerator / denominator };
}

export type LookupMetrics = Readonly<{
  items: number;
  okRate: Ratio;
  /** Tier A: required lexemes found by lemma and POS (Tier B lemma variants count). */
  tierALemmaRecall: Ratio;
  /** Tiers A and A-amb: golden readings (lexeme + tag combination) produced. Reported, not gated: lists include rare readings such as the vocative. */
  readingRecall: Ratio;
  /** Tiers A and A-amb: returned analyses supported by a listed reading. Penalizes excessive or unsupported readings (gated). */
  readingPrecision: Ratio;
  /** Tier A-amb: items with every required reading present. */
  ambiguityCoverage: Ratio;
  /** Tiers A and A-amb: tagged required readings found with correct tags; missing readings count as wrong (gated). */
  tagAccuracy: Ratio;
  /** Same readings, coverage only: found at all. */
  tagCoverage: Ratio;
  /** Same readings, correctness only: correct among those found (reported, not gated). */
  tagCorrectnessWhenFound: Ratio;
  negativeAccuracy: Ratio;
  suggestionAccuracy: Ratio;
  /** Tier C and convention checks on all items: prompt adherence (not gating). */
  conventionAdherence: Ratio;
  extraAnalyses: number;
  /** Confirmed invalid (invented) lemmas returned, tiers A and A-amb. */
  invalidLemmaAnalyses: number;
}>;

export function aggregateLookupScores(scores: readonly ItemScore[]): LookupMetrics {
  const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
  const tierA = scores.filter(score => score.tier === 'A');
  const ambiguous = scores.filter(score => score.tier === 'A-amb');
  const gated = [...tierA, ...ambiguous];
  const negatives = scores.filter(score => score.negativeCorrect !== null);
  const suggestions = scores.filter(score => score.suggestionCorrect !== null);
  const conventions = scores.flatMap(score => score.conventions);

  return {
    items: scores.length,
    okRate: ratio(scores.filter(score => score.ok).length, scores.length),
    tierALemmaRecall: ratio(sum(tierA.map(score => score.requiredMatched)), sum(tierA.map(score => score.requiredTotal))),
    readingRecall: ratio(sum(gated.map(score => score.goldenReadingsFound)), sum(gated.map(score => score.goldenReadingsTotal))),
    readingPrecision: ratio(sum(gated.map(score => score.analysesSupported)), sum(gated.map(score => score.analysesReturned))),
    ambiguityCoverage: ratio(ambiguous.filter(score => score.requiredMatched === score.requiredTotal).length, ambiguous.length),
    tagAccuracy: ratio(sum(gated.map(score => score.tagReadingsCorrect)), sum(gated.map(score => score.tagReadingsTotal))),
    tagCoverage: ratio(sum(gated.map(score => score.tagReadingsFound)), sum(gated.map(score => score.tagReadingsTotal))),
    tagCorrectnessWhenFound: ratio(sum(gated.map(score => score.tagReadingsCorrect)), sum(gated.map(score => score.tagReadingsFound))),
    negativeAccuracy: ratio(negatives.filter(score => score.negativeCorrect).length, negatives.length),
    suggestionAccuracy: ratio(suggestions.filter(score => score.suggestionCorrect).length, suggestions.length),
    conventionAdherence: ratio(conventions.filter(check => check.passed).length, conventions.length),
    extraAnalyses: sum(scores.map(score => score.extras.length)),
    invalidLemmaAnalyses: sum(gated.map(score => score.invalidAnalyses.length)),
  };
}

/** Share of items whose lexeme identities are identical in every repetition (risk R-09). */
export function repeatStability(repetitions: readonly (readonly ItemScore[])[]): Ratio {
  const byItem = new Map<string, string[]>();
  for (const run of repetitions) {
    for (const score of run) {
      if (!score.ok) {
        continue;
      }
      const list = byItem.get(score.itemId) ?? [];
      list.push(score.identityKeys.join(';'));
      byItem.set(score.itemId, list);
    }
  }
  const compared = [...byItem.values()].filter(list => list.length > 1);
  return ratio(compared.filter(list => new Set(list).size === 1).length, compared.length);
}

/** Schema validity and linguistic correctness are independent: a schema-valid answer is not "correct". */
export type GateKind = 'completeness' | 'schema' | 'correctness';
export type Gate = Readonly<{ kind: GateKind; name: string; threshold: number; actual: number | null; passed: boolean }>;

/**
 * Model-choice gates (plan R2-4, pilot refinements). Convention adherence and
 * reading recall are reported, never gated; latency is a diagnostic (see
 * latencyStats). `completeness` = executed / planned cases.
 */
export function modelChoiceGates(metrics: LookupMetrics, completeness: Ratio): readonly Gate[] {
  const atLeast = (kind: GateKind, name: string, value: number | null, threshold: number): Gate =>
    ({ kind, name, threshold, actual: value, passed: value !== null && value >= threshold });
  return [
    atLeast('completeness', 'run_complete', completeness.value, 1),
    atLeast('schema', 'schema_valid_rate', metrics.okRate.value, 1),
    atLeast('correctness', 'tier_a_lemma_recall', metrics.tierALemmaRecall.value, 0.9),
    atLeast('correctness', 'ambiguity_coverage', metrics.ambiguityCoverage.value, 0.8),
    atLeast('correctness', 'reading_precision', metrics.readingPrecision.value, 0.85),
    atLeast('correctness', 'tag_accuracy', metrics.tagAccuracy.value, 0.85),
  ];
}

export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)] ?? null;
}

export type LatencyStats = Readonly<{ calls: number; p50Ms: number | null; p95Ms: number | null; withinTarget: Ratio }>;

/** Diagnostic latency summary; `targetMs` (4 s for lookups) is not a gate. */
export function latencyStats(latencies: readonly number[], targetMs: number): LatencyStats {
  return {
    calls: latencies.length,
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    withinTarget: ratio(latencies.filter(latency => latency <= targetMs).length, latencies.length),
  };
}
