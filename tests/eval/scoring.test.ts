import { describe, expect, it } from 'vitest';
import type { GrammaticalTags } from '../../shared/contracts/dictionary';
import { goldenItem } from './golden/morphology';
import { aggregateLookupScores, latencyStats, modelChoiceGates, percentile, ratio, repeatStability, scoreLookup } from './scoring';
import type { AnalysisForScoring, LookupOutcome } from './scoring';

const none: GrammaticalTags = { verbForm: null, case: null, number: null, gender: null, person: null, tense: null, mood: null, degree: null };

function a(lemma: string, pos: AnalysisForScoring['pos'], discriminator: AnalysisForScoring['discriminator'], tags: Partial<GrammaticalTags> = {}): AnalysisForScoring {
  return { lemma, pos, discriminator, tags: { ...none, ...tags } };
}

function outcome(analyses: AnalysisForScoring[], overrides: Partial<LookupOutcome> = {}): LookupOutcome {
  return { ok: true, isPolish: true, suggestion: null, analyses, ...overrides };
}

describe('scoreLookup', () => {
  it('scores a correct analysis of psa', () => {
    const score = scoreLookup(goldenItem('noun-psa'), outcome([
      a('pies', 'noun', 'm2', { case: 'gen', number: 'sg' }),
      a('pies', 'noun', 'm2', { case: 'acc', number: 'sg' }),
    ]));
    expect(score).toMatchObject({ requiredMatched: 1, requiredTotal: 1, tagReadingsTotal: 1, tagReadingsFound: 1, tagReadingsCorrect: 1, extras: [] });
    expect(score.conventions.every(check => check.passed)).toBe(true);
  });

  it('counts wrong tags without failing lemma recall', () => {
    const score = scoreLookup(goldenItem('noun-psa'), outcome([a('pies', 'noun', 'm2', { case: 'nom', number: 'sg' })]));
    expect(score).toMatchObject({ requiredMatched: 1, tagReadingsFound: 1, tagReadingsCorrect: 0 });
  });

  it('marks a reading wrong when any of its analyses has unacceptable tags', () => {
    const score = scoreLookup(goldenItem('noun-psa'), outcome([
      a('pies', 'noun', 'm2', { case: 'gen', number: 'sg' }),
      a('pies', 'noun', 'm2', { case: 'dat', number: 'sg' }),
    ]));
    expect(score).toMatchObject({ tagReadingsFound: 1, tagReadingsCorrect: 0 });
  });

  // Regression (review finding 1): a missing reading used to drop out of the tag denominator.
  it('counts a missing tagged reading against tag accuracy', () => {
    const score = scoreLookup(goldenItem('amb-mam'), outcome([a('mieć', 'verb', 'impf', { tense: 'present', person: '1', number: 'sg' })]));
    expect(score).toMatchObject({ tagReadingsTotal: 2, tagReadingsFound: 1, tagReadingsCorrect: 1 });
    const metrics = aggregateLookupScores([score]);
    expect(metrics.tagAccuracy.value).toBe(0.5);
    expect(metrics.tagCoverage.value).toBe(0.5);
    expect(metrics.tagCorrectnessWhenFound.value).toBe(1);

    const nothing = aggregateLookupScores([scoreLookup(goldenItem('noun-psa'), outcome([]))]);
    expect(nothing.tagAccuracy).toMatchObject({ numerator: 0, denominator: 1, value: 0 });
  });

  // Pilot refinement 1: lemma recall, reading recall, reading precision, and tag accuracy are separate.
  it('measures reading recall over the listed tag combinations', () => {
    const one = scoreLookup(goldenItem('noun-psa'), outcome([a('pies', 'noun', 'm2', { case: 'gen', number: 'sg' })]));
    expect(one).toMatchObject({ requiredMatched: 1, goldenReadingsTotal: 2, goldenReadingsFound: 1 });
    const metrics = aggregateLookupScores([one]);
    expect(metrics.tierALemmaRecall.value).toBe(1);
    expect(metrics.readingRecall.value).toBe(0.5);
  });

  it('does not reward excessive or unsupported readings: they lower reading precision', () => {
    const exact = scoreLookup(goldenItem('noun-psa'), outcome([
      a('pies', 'noun', 'm2', { case: 'gen', number: 'sg' }),
      a('pies', 'noun', 'm2', { case: 'acc', number: 'sg' }),
    ]));
    const padded = scoreLookup(goldenItem('noun-psa'), outcome([
      a('pies', 'noun', 'm2', { case: 'gen', number: 'sg' }),
      a('pies', 'noun', 'm2', { case: 'acc', number: 'sg' }),
      a('pies', 'noun', 'm2', { case: 'dat', number: 'sg' }), // unsupported tags
      a('psać', 'verb', 'impf'), // unsupported lemma
    ]));
    expect(aggregateLookupScores([exact]).readingPrecision.value).toBe(1);
    const metrics = aggregateLookupScores([padded]);
    // Recall is the same, precision drops, so padding cannot raise the score.
    expect(metrics.readingRecall.value).toBe(1);
    expect(metrics.readingPrecision).toMatchObject({ numerator: 2, denominator: 4, value: 0.5 });
    expect(modelChoiceGates(metrics, ratio(1, 1)).find(gate => gate.name === 'reading_precision')?.passed).toBe(false);
  });

  it('counts optional readings as supported without requiring them', () => {
    const score = scoreLookup(goldenItem('amb-byla'), outcome([
      a('być', 'verb', 'impf', { tense: 'past', person: '3', number: 'sg', gender: 'f' }),
      a('były', 'adj', ''),
    ]));
    expect(score).toMatchObject({ requiredMatched: 1, requiredTotal: 1, analysesReturned: 2, analysesSupported: 2, extras: [] });
  });

  // Golden corrections approved 2026-11-16.
  it('requires masculine gender for mógłbym', () => {
    const tags = { mood: 'conditional', person: '1', number: 'sg' } as const;
    expect(scoreLookup(goldenItem('verb-moglbym'), outcome([a('móc', 'verb', 'impf', { ...tags, gender: 'm1' })])).tagReadingsCorrect).toBe(1);
    expect(scoreLookup(goldenItem('verb-moglbym'), outcome([a('móc', 'verb', 'impf', { ...tags, gender: 'f' })])).tagReadingsCorrect).toBe(0);
    expect(scoreLookup(goldenItem('verb-moglbym'), outcome([a('móc', 'verb', 'impf', tags)])).tagReadingsCorrect).toBe(0);
  });

  it('accepts wielki for większego and checks case, gender and animacy', () => {
    const gen = { case: 'gen', number: 'sg', degree: 'com' } as const;
    const acc = { case: 'acc', number: 'sg', degree: 'com' } as const;
    const good = scoreLookup(goldenItem('adj-wiekszego'), outcome([a('wielki', 'adj', '', { ...gen, gender: 'n' }), a('wielki', 'adj', '', { ...acc, gender: 'm2' })]));
    expect(good).toMatchObject({ requiredMatched: 1, goldenReadingsTotal: 2, goldenReadingsFound: 2, analysesSupported: 2, tagReadingsCorrect: 1 });
    expect(good.conventions).toContainEqual({ check: 'preferred_lemma', passed: true });
    // Unspecified gender is accepted; accusative of an inanimate masculine or neuter is not.
    expect(scoreLookup(goldenItem('adj-wiekszego'), outcome([a('duży', 'adj', '', gen)])).tagReadingsCorrect).toBe(1);
    const inanimate = scoreLookup(goldenItem('adj-wiekszego'), outcome([a('duży', 'adj', '', { ...acc, gender: 'm3' })]));
    expect(inanimate).toMatchObject({ tagReadingsCorrect: 0, analysesSupported: 0 });
    expect(scoreLookup(goldenItem('adj-wiekszego'), outcome([a('większy', 'adj', '', gen)])).conventions)
      .toContainEqual({ check: 'preferred_lemma', passed: false });
  });

  it('counts valid optional readings as supported, never as false positives', () => {
    const byla = scoreLookup(goldenItem('amb-byla'), outcome([
      a('być', 'verb', 'impf', { tense: 'past', person: '3', number: 'sg', gender: 'f' }),
      a('była', 'noun', 'f', { case: 'nom', number: 'sg' }),
    ]));
    expect(byla).toMatchObject({ analysesReturned: 2, analysesSupported: 2, extras: [] });
    const stali = scoreLookup(goldenItem('amb-stali'), outcome([
      a('stal', 'noun', 'f', { case: 'gen', number: 'sg' }),
      a('stać', 'verb', 'impf', { tense: 'past', person: '3', number: 'pl' }),
      a('stały', 'adj', '', { case: 'nom', number: 'pl', gender: 'm1' }),
      a('stały', 'noun', 'm1', { case: 'voc', number: 'pl' }),
    ]));
    expect(stali).toMatchObject({ requiredMatched: 2, analysesReturned: 4, analysesSupported: 4 });
    // An optional reading with impossible tags is still unsupported.
    const wrong = scoreLookup(goldenItem('amb-stali'), outcome([a('stały', 'adj', '', { case: 'gen', number: 'sg' })]));
    expect(wrong.analysesSupported).toBe(0);
  });

  it('records a confirmed invalid lemma as a linguistic error, but leaves other unknown lemmas unclassified', () => {
    const score = scoreLookup(goldenItem('noun-ludzi'), outcome([
      a('człowiek', 'noun', 'm1', { case: 'gen', number: 'pl' }),
      a('ludzić', 'verb', 'impf'),
      a('ludzik', 'noun', 'm2'),
    ]));
    expect(score.invalidAnalyses.map(analysis => analysis.lemma)).toEqual(['ludzić']);
    expect(score.extras.map(analysis => analysis.lemma)).toEqual(['ludzik']);
    expect(score).toMatchObject({ analysesReturned: 3, analysesSupported: 1 });
    expect(aggregateLookupScores([score]).invalidLemmaAnalyses).toBe(1);
  });

  it('applies the golden corrections of 2026-11-17 (stal gen pl, księży, mamić)', () => {
    const stali = scoreLookup(goldenItem('amb-stali'), outcome([
      a('stać', 'verb', 'impf', { tense: 'past', person: '3', number: 'pl' }),
      a('stal', 'noun', 'f', { case: 'gen', number: 'pl' }),
    ]));
    expect(stali).toMatchObject({ analysesSupported: 2, tagReadingsCorrect: 2 });
    const ksieza = scoreLookup(goldenItem('noun-ksieza'), outcome([
      a('ksiądz', 'noun', 'm1', { case: 'nom', number: 'pl' }),
      a('księży', 'adj', '', { case: 'nom', number: 'sg', gender: 'f' }),
    ]));
    expect(ksieza).toMatchObject({ analysesReturned: 2, analysesSupported: 2, extras: [] });
    const mam = scoreLookup(goldenItem('amb-mam'), outcome([
      a('mieć', 'verb', 'impf', { tense: 'present', person: '1', number: 'sg' }),
      a('mama', 'noun', 'f', { case: 'gen', number: 'pl' }),
      a('mamić', 'verb', 'impf', { mood: 'imperative', person: '2', number: 'sg' }),
    ]));
    expect(mam).toMatchObject({ analysesReturned: 3, analysesSupported: 3, extras: [] });
  });

  it('requires every reading of an ambiguous form', () => {
    const score = scoreLookup(goldenItem('amb-mam'), outcome([a('mieć', 'verb', 'impf', { tense: 'present', person: '1', number: 'sg' })]));
    expect(score).toMatchObject({ requiredMatched: 1, requiredTotal: 2 });
  });

  it('accepts a Tier B lemma variant but reports the product convention as not followed', () => {
    const score = scoreLookup(goldenItem('verb-zrobiony'), outcome([a('zrobiony', 'adj', '')]));
    expect(score.requiredMatched).toBe(1);
    expect(score.conventions).toContainEqual({ check: 'preferred_lemma', passed: false });
  });

  it('checks the single-lexeme convention for same-paradigm homonyms', () => {
    const split = scoreLookup(goldenItem('conv-zamek'), outcome([a('zamek', 'noun', 'm3', { case: 'nom', number: 'sg' }), a('zamek', 'noun', 'm1', { case: 'nom', number: 'sg' })]));
    expect(split.conventions).toContainEqual({ check: 'single_lexeme', passed: false });
    expect(split.conventions).toContainEqual({ check: 'discriminator', passed: false });
  });

  it('flags forbidden lemmas and lists unlisted analyses as extras', () => {
    const score = scoreLookup(goldenItem('conv-piesek'), outcome([a('piesek', 'noun', 'm2', { case: 'nom', number: 'sg' }), a('pies', 'noun', 'm2')]));
    expect(score.conventions).toContainEqual({ check: 'forbidden_lemma_absent', passed: false });
    expect(score.extras.map(extra => extra.lemma)).toEqual(['pies']);
  });

  it('flags a suggestion for a valid word, and scores required suggestions', () => {
    const valid = scoreLookup(goldenItem('base-pies'), outcome([a('pies', 'noun', 'm2', { case: 'nom', number: 'sg' })], { suggestion: 'piec' }));
    expect(valid.conventions).toContainEqual({ check: 'no_suggestion_for_valid_word', passed: false });

    expect(scoreLookup(goldenItem('sugg-zolw'), outcome([], { suggestion: 'Żółw' })).suggestionCorrect).toBe(true);
    expect(scoreLookup(goldenItem('sugg-zolw'), outcome([])).suggestionCorrect).toBe(false);
  });

  it('scores negatives and treats failed calls as misses (fail-closed)', () => {
    expect(scoreLookup(goldenItem('neg-hund'), outcome([], { isPolish: false })).negativeCorrect).toBe(true);
    expect(scoreLookup(goldenItem('neg-hund'), outcome([], { ok: false })).negativeCorrect).toBe(false);
    const failed = scoreLookup(goldenItem('noun-psa'), outcome([a('pies', 'noun', 'm2')], { ok: false }));
    expect(failed).toMatchObject({ ok: false, requiredMatched: 0 });
  });
});

describe('aggregates and gates', () => {
  it('computes tier metrics separately', () => {
    const scores = [
      scoreLookup(goldenItem('noun-psa'), outcome([a('pies', 'noun', 'm2', { case: 'gen', number: 'sg' })])),
      scoreLookup(goldenItem('noun-rak'), outcome([a('ręka', 'noun', 'f', { case: 'gen', number: 'pl' })])),
      scoreLookup(goldenItem('amb-mam'), outcome([a('mieć', 'verb', 'impf')])),
      scoreLookup(goldenItem('neg-hund'), outcome([], { isPolish: false })),
    ];
    const metrics = aggregateLookupScores(scores);
    expect(metrics.tierALemmaRecall).toMatchObject({ numerator: 2, denominator: 2, value: 1 });
    expect(metrics.ambiguityCoverage).toMatchObject({ numerator: 0, denominator: 1 });
    expect(metrics.negativeAccuracy.value).toBe(1);

    const gates = modelChoiceGates(metrics, ratio(4, 4));
    expect(gates.find(gate => gate.name === 'run_complete')?.passed).toBe(true);
    expect(gates.find(gate => gate.name === 'tier_a_lemma_recall')?.passed).toBe(true);
    expect(gates.find(gate => gate.name === 'ambiguity_coverage')?.passed).toBe(false);
  });

  it('keeps schema validity and linguistic correctness as separate gates, and latency out of the gates', () => {
    // Schema-valid (ok) but linguistically wrong: the schema gate passes, correctness gates fail.
    const wrong = aggregateLookupScores([scoreLookup(goldenItem('noun-psa'), outcome([a('pies', 'verb', 'impf')]))]);
    const gates = modelChoiceGates(wrong, ratio(1, 1));
    expect(gates.find(gate => gate.name === 'schema_valid_rate')).toMatchObject({ kind: 'schema', passed: true });
    expect(gates.filter(gate => gate.kind === 'correctness').some(gate => gate.passed)).toBe(false);
    expect(gates.some(gate => gate.name.includes('latency'))).toBe(false);
  });

  // Regression (review finding 4): perfect scores on a partial run must not pass.
  it('fails the completeness gate for an incomplete run', () => {
    const perfect = aggregateLookupScores([scoreLookup(goldenItem('noun-rak'), outcome([a('ręka', 'noun', 'f', { case: 'gen', number: 'pl' })]))]);
    const gates = modelChoiceGates(perfect, ratio(1, 12));
    expect(gates.find(gate => gate.name === 'tier_a_lemma_recall')?.passed).toBe(true);
    expect(gates.find(gate => gate.name === 'run_complete')).toMatchObject({ passed: false, actual: 1 / 12 });
    expect(modelChoiceGates(perfect, ratio(0, 0)).find(gate => gate.name === 'run_complete')?.passed).toBe(false);
  });

  it('summarizes latency diagnostically: p50, p95, and the share within the target', () => {
    expect(latencyStats([1000, 2000, 3000, 5000], 4000)).toEqual({
      calls: 4, p50Ms: 2000, p95Ms: 5000, withinTarget: { numerator: 3, denominator: 4, value: 0.75 },
    });
    expect(latencyStats([], 4000)).toMatchObject({ p50Ms: null, p95Ms: null, withinTarget: { value: null } });
  });

  it('measures repeat stability of lexeme identities', () => {
    const run = (discriminator: 'm2' | 'm1') => [scoreLookup(goldenItem('noun-psa'), outcome([a('pies', 'noun', discriminator)]))];
    expect(repeatStability([run('m2'), run('m2')]).value).toBe(1);
    expect(repeatStability([run('m2'), run('m1')]).value).toBe(0);
  });

  it('computes nearest-rank percentiles', () => {
    expect(percentile([], 95)).toBeNull();
    expect(percentile([100, 200, 300, 400], 95)).toBe(400);
    expect(percentile([100, 200, 300, 400], 50)).toBe(200);
  });
});
