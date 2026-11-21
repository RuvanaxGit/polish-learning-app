import { tagCategories } from '../../shared/contracts/dictionary';
import type { Discriminator, GrammaticalTags, PartOfSpeech } from '../../shared/contracts/dictionary';
import type { Details } from '../../shared/contracts/details';
import { paradigmToWordForms } from '../../shared/dictionary/paradigm';
import type { TaggedForm } from '../../shared/dictionary/paradigm';
import type { DetailsOutput } from '../../server/core/modules/llm/index';
import { normalize } from '../../server/core/shared/text';
import type { CallRecord } from './call';
import type { DetailsExpectation, ExpectedForm } from './golden/details';
import type { TagSpec } from './golden/morphology';
import { latencyStats, ratio } from './scoring';
import type { LatencyStats, Ratio } from './scoring';

// Details scoring in three independent layers (D-40):
// 1. schema validity: the call status (CallRecord), reported as is;
// 2. content completeness: checked here independently of the prompt's refine
//    step, so a refine bug (or v1, which only warned) cannot hide a defect;
// 3. linguistic correctness: golden expectations (forms, conditional, absent
//    forms, aspect partner, meaning count) and manual CSV review.

/** PRD performance target for uncached details (p95); reported per model, not a verdict on its own. */
export const DETAILS_P95_TARGET_MS = 15_000;

export type DetailsGeneration = 'v1' | 'v2';

/** One details result in a generation-independent shape: v1 forms as given, v2 forms through the paradigm mapper. */
export type DetailsView = Readonly<{
  generation: DetailsGeneration;
  meanings: readonly Readonly<{ translation: string; explanation: string | null; register: string | null; examples: readonly Readonly<{ pl: string; translation: string }>[] }>[];
  forms: readonly TaggedForm[];
  aspectPartner: string | null;
}>;

export type DetailsLexeme = Readonly<{ lemma: string; pos: PartOfSpeech; discriminator: Discriminator }>;

export function viewOfV1(output: DetailsOutput): DetailsView {
  return { generation: 'v1', meanings: output.meanings, forms: output.forms, aspectPartner: output.aspectPartner };
}

export function viewOfV2(details: Details, lexeme: DetailsLexeme): DetailsView {
  return { generation: 'v2', meanings: details.meanings, forms: paradigmToWordForms(lexeme, details.paradigm), aspectPartner: details.aspectPartner };
}

// ---------------------------------------------------------------------------
// Layer 2: content completeness

export type ContentCheck = Readonly<{
  complete: boolean;
  /** Meanings with at least 2 distinct, non-empty examples. */
  meaningsWithExamples: Ratio;
  /** Diagnostic: examples containing a form of the lexeme (inflected forms outside the paradigm count as misses). */
  examplesUsingLexeme: Ratio;
  problems: readonly string[];
}>;

const tokenKey = (value: string) => normalize(value).key;

function distinctExamples(examples: DetailsView['meanings'][number]['examples']): number {
  const keys = examples.filter(example => example.pl.trim() !== '' && example.translation.trim() !== '').map(example => tokenKey(example.pl));
  return new Set(keys).size;
}

/** Minimum forms per part of speech, mirroring the v2 refine rules (independent re-implementation). */
function paradigmProblems(lexeme: DetailsLexeme, forms: readonly TaggedForm[]): string[] {
  const has = (spec: TagSpec) => forms.some(entry => fits(spec, entry.tags));
  switch (lexeme.pos) {
    case 'noun':
      return has({ case: 'nom' }) ? [] : ['paradigm_missing_nom'];
    case 'adj':
      return has({ case: 'nom', number: 'sg' }) ? [] : ['paradigm_missing_nom_sg'];
    case 'verb': {
      const problems: string[] = [];
      if (!forms.some(entry => entry.tags.tense === 'present' || entry.tags.tense === 'future')) {
        problems.push('paradigm_missing_nonPast');
      }
      if (!has({ tense: 'past' })) {
        problems.push('paradigm_missing_past');
      }
      return problems;
    }
    default:
      return [];
  }
}

export function checkContent(lexeme: DetailsLexeme, view: DetailsView): ContentCheck {
  const problems: string[] = [];
  if (view.meanings.length === 0) {
    problems.push('no_meanings');
  }
  view.meanings.forEach((meaning, index) => {
    if (meaning.translation.trim() === '') {
      problems.push(`meaning_${index}_no_translation`);
    }
    if (distinctExamples(meaning.examples) < 2) {
      problems.push(`meaning_${index}_examples_lt_2`);
    }
  });
  problems.push(...paradigmProblems(lexeme, view.forms));

  const formKeys = new Set([lexeme.lemma, ...view.forms.map(entry => entry.form)].map(form => formKey(form)));
  const examples = view.meanings.flatMap(meaning => meaning.examples);
  const usingLexeme = examples.filter(example => tokenKey(example.pl).split(/[^\p{L}]+/u).some(token => formKeys.has(token)));

  return {
    complete: problems.length === 0,
    meaningsWithExamples: ratio(view.meanings.filter(meaning => distinctExamples(meaning.examples) >= 2).length, view.meanings.length),
    examplesUsingLexeme: ratio(usingLexeme.length, examples.length),
    problems,
  };
}

// ---------------------------------------------------------------------------
// Layer 3: linguistic correctness against golden expectations

export type DetailsScore = Readonly<{
  lexeme: string;
  model: string;
  /** False when the call produced no usable output: every check below then fails. */
  ok: boolean;
  formRecall: Ratio;
  missingForms: readonly string[];
  /** Forms only the v2 paradigm provides (derived conditional, comparison); null when not expected or scoring a v1 output. */
  v2FormRecall: Ratio | null;
  missingV2Forms: readonly string[];
  /** Forms that must not exist (e.g. singular of a plural-only noun); null when none are listed. */
  absentFormsOk: boolean | null;
  unexpectedForms: readonly string[];
  /** Null when the expectation does not score the aspect partner. */
  aspectPartnerCorrect: boolean | null;
  /** Null when no minimum is set. */
  meaningsSufficient: boolean | null;
  meanings: number;
}>;

// Reflexive "się" may or may not be repeated in each form; compare without it.
function formKey(form: string): string {
  return normalize(form).key.replace(/\s+się$/u, '').replace(/^się\s+/u, '');
}

function fits(spec: TagSpec, tags: GrammaticalTags): boolean {
  return tagCategories.every(category => spec[category] === undefined || spec[category] === tags[category]);
}

function missing(expected: readonly ExpectedForm[], forms: readonly TaggedForm[]): string[] {
  return expected
    .filter(entry => !forms.some(form => formKey(form.form) === formKey(entry.form) && entry.tags.some(spec => fits(spec, form.tags))))
    .map(entry => entry.form);
}

export function scoreDetails(expectation: DetailsExpectation, model: string, view: DetailsView | null): DetailsScore {
  const forms = view?.forms ?? [];
  const missingForms = missing(expectation.requiredForms, forms);

  const v2Forms = expectation.v2Forms ?? [];
  const scoreV2Forms = v2Forms.length > 0 && view?.generation !== 'v1';
  const missingV2Forms = scoreV2Forms ? missing(v2Forms, forms) : [];

  const absent = expectation.absent ?? [];
  const unexpectedForms = forms.filter(entry => absent.some(spec => fits(spec, entry.tags))).map(entry => entry.form);

  let aspectPartnerCorrect: boolean | null = null;
  if (expectation.aspectPartner) {
    const actual = view?.aspectPartner ?? null;
    aspectPartnerCorrect = view !== null
      && expectation.aspectPartner.accepted.some(accepted => (accepted === null ? actual === null : actual !== null && formKey(actual) === formKey(accepted)));
  }

  const meanings = view?.meanings.length ?? 0;
  return {
    lexeme: expectation.lexeme.lemma,
    model,
    ok: view !== null,
    formRecall: ratio(expectation.requiredForms.length - missingForms.length, expectation.requiredForms.length),
    missingForms,
    v2FormRecall: scoreV2Forms ? ratio(v2Forms.length - missingV2Forms.length, v2Forms.length) : null,
    missingV2Forms,
    absentFormsOk: absent.length === 0 ? null : view !== null && unexpectedForms.length === 0,
    unexpectedForms: [...new Set(unexpectedForms)],
    aspectPartnerCorrect,
    meaningsSufficient: expectation.minMeanings === undefined ? null : view !== null && meanings >= expectation.minMeanings,
    meanings,
  };
}

export type DetailsMetrics = Readonly<{
  model: string;
  entries: number;
  formRecall: Ratio;
  v2FormRecall: Ratio;
  absentChecks: Ratio;
  aspectPartnerAccuracy: Ratio;
  meaningChecks: Ratio;
}>;

const sumRatio = (ratios: readonly Ratio[]) => ratio(ratios.reduce((total, entry) => total + entry.numerator, 0), ratios.reduce((total, entry) => total + entry.denominator, 0));

export function aggregateDetailsScores(scores: readonly DetailsScore[]): DetailsMetrics[] {
  const models = [...new Set(scores.map(score => score.model))];
  return models.map((model) => {
    const group = scores.filter(score => score.model === model);
    const partner = group.filter(score => score.aspectPartnerCorrect !== null);
    const meaning = group.filter(score => score.meaningsSufficient !== null);
    const absent = group.filter(score => score.absentFormsOk !== null);
    return {
      model,
      entries: group.length,
      formRecall: sumRatio(group.map(score => score.formRecall)),
      v2FormRecall: sumRatio(group.flatMap(score => (score.v2FormRecall ? [score.v2FormRecall] : []))),
      absentChecks: ratio(absent.filter(score => score.absentFormsOk).length, absent.length),
      aspectPartnerAccuracy: ratio(partner.filter(score => score.aspectPartnerCorrect).length, partner.length),
      meaningChecks: ratio(meaning.filter(score => score.meaningsSufficient).length, meaning.length),
    };
  });
}

// ---------------------------------------------------------------------------
// Per-model layer summary (all details calls, golden or not)

export type DetailsContentRow = Readonly<{
  subject: string;
  model: string;
  status: CallRecord['status'];
  /** Null when the call failed before content could be checked (layer 1 failure). */
  content: ContentCheck | null;
}>;

export type DetailsLayerMetrics = Readonly<{
  model: string;
  calls: number;
  /** Layer 1: outputs that passed the provider and schema. */
  schemaValid: Ratio;
  /** Layer 2: schema-valid outputs that are complete (refine-rejected as incomplete counts as incomplete). */
  contentComplete: Ratio;
  meaningsWithExamples: Ratio;
  examplesUsingLexeme: Ratio;
  latency: LatencyStats;
  overProductionTimeout: Ratio;
}>;

const SCHEMA_VALID: readonly CallRecord['status'][] = ['ok', 'content_incomplete', 'refine_failed'];

export function aggregateDetailsLayers(rows: readonly DetailsContentRow[], records: readonly CallRecord[]): DetailsLayerMetrics[] {
  const details = records.filter(record => record.feature === 'details');
  const models = [...new Set(details.map(record => record.model))];
  return models.map((model) => {
    const calls = details.filter(record => record.model === model);
    const group = rows.filter(row => row.model === model);
    const valid = group.filter(row => SCHEMA_VALID.includes(row.status));
    const checked = group.flatMap(row => (row.content ? [row.content] : []));
    return {
      model,
      calls: calls.length,
      schemaValid: ratio(valid.length, group.length),
      contentComplete: ratio(valid.filter(row => row.status === 'ok' && row.content?.complete === true).length, valid.length),
      meaningsWithExamples: sumRatio(checked.map(content => content.meaningsWithExamples)),
      examplesUsingLexeme: sumRatio(checked.map(content => content.examplesUsingLexeme)),
      latency: latencyStats(calls.filter(record => record.status !== 'provider_error' || record.errorKind === 'timeout').map(record => record.latencyMs), DETAILS_P95_TARGET_MS),
      overProductionTimeout: ratio(calls.filter(record => record.latencyMs > record.productionTimeoutMs || record.errorKind === 'timeout').length, calls.length),
    };
  });
}
