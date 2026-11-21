import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { priceForModel } from '../../server/core/modules/llm/index';
import type { CallRecord } from './call';
import { costBreakdown } from './cost-breakdown';
import { DETAILS_P95_TARGET_MS } from './details-scoring';
import { evaluationFailures } from './exit-status';
import type { StageReport } from './run-stage';
import { latencyStats } from './scoring';
import type { LatencyStats, Ratio } from './scoring';

// D-27 defaults, used only for the token-cap analysis (nothing here changes them).
const DAILY_TOKENS_PER_USER = 50_000;
const DAILY_LOOKUPS_PER_USER = 30;
const DAILY_DETAILS_PER_USER = 10;
const HEADROOM_WARNING = 0.75;

const usd = (microUsd: number) => `$${(microUsd / 1_000_000).toFixed(4)}`;
const pct = (value: Ratio | null) => (value?.value == null ? 'n/a' : `${(value.value * 100).toFixed(1)}% (${value.numerator}/${value.denominator})`);
const ms = (value: number | null) => (value === null ? 'n/a' : `${value} ms`);
const latencyText = (stats: LatencyStats, targetLabel = '4 s') => `p50 ${ms(stats.p50Ms)}, p95 ${ms(stats.p95Ms)}, within ${targetLabel} ${pct(stats.withinTarget)}`;

/**
 * Approximate split of a refined details output between meanings and the
 * paradigm, by JSON characters (token counts per part are not reported by the
 * provider). Null when the output is not a details v2 value.
 */
function paradigmShare(output: unknown): number | null {
  if (typeof output !== 'object' || output === null || !('paradigm' in output) || !('meanings' in output)) {
    return null;
  }
  const paradigm = JSON.stringify(output.paradigm).length;
  const meanings = JSON.stringify(output.meanings).length;
  return paradigm + meanings === 0 ? null : paradigm / (paradigm + meanings);
}

function csvCell(value: string | number): string {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function sum(records: readonly CallRecord[], pick: (record: CallRecord) => number): number {
  return records.reduce((total, record) => total + pick(record), 0);
}

function mean(records: readonly CallRecord[], pick: (record: CallRecord) => number): number {
  return records.length === 0 ? 0 : Math.round(sum(records, pick) / records.length);
}

function groupBy(records: readonly CallRecord[]): [string, string, CallRecord[]][] {
  const groups = new Map<string, CallRecord[]>();
  for (const record of records) {
    groups.set(`${record.feature}|${record.model}`, [...(groups.get(`${record.feature}|${record.model}`) ?? []), record]);
  }
  return [...groups].map(([groupKey, group]) => {
    const [feature = '', model = ''] = groupKey.split('|');
    return [feature, model, group];
  });
}

const totalTokens = (record: CallRecord) => (record.usage ? record.usage.inputTokens + record.usage.outputTokens : 0);

export function formatSummary(report: StageReport): string {
  const lines: string[] = [];
  const { records } = report;
  const withUsage = records.filter(record => record.usage !== null);

  lines.push(`# Live evaluation: ${report.stage}`, '');
  lines.push(`- Golden set: ${report.goldenSetStatus}`);
  lines.push(`- Prompts: ${Object.entries(report.promptVersions).map(([name, version]) => `${name}=${version}`).join(', ')}`);
  lines.push(`- Models: fast=${report.fastModels.join(', ')}; detail=${report.detailModels.join(', ')}`);
  lines.push(`- Spend (application estimate, not provider billing): ${usd(report.spentMicroUsd)} of cap ${usd(report.capMicroUsd)}; planned pre-call estimate ${usd(report.plannedEstimateMicroUsd)}`);
  lines.push('- Cap scope: this execution only; repeated runs each get a fresh cap. No automatic retries.');
  lines.push(`- Calls: ${records.length}; planned steps: ${report.plannedSteps}; skipped: ${report.skippedSteps}; stop reason: ${report.stopReason ?? 'none'}`);
  if (report.abortReason) {
    lines.push(`- **ABORTED: ${report.abortReason}** (completed calls and their costs are still listed below)`);
  }
  lines.push(`- Charged at the heuristic estimate (usage unknown): ${records.filter(record => record.accounting === 'estimate').length}`);
  lines.push(`- Calls: through the LLM gateway as a system job (provider: ${report.provider}); every call is in the ledger (llm_usage, user_id NULL)`);
  lines.push(`- Timeouts: production (lookup ${report.timeouts.lookupMs / 1000} s, details ${report.timeouts.detailsMs / 1000} s); a slower call is recorded as a timeout`);
  lines.push('- Details prompt: v2 (per part of speech)');
  if (report.stage !== 'smoke') {
    const failures = evaluationFailures(report);
    lines.push(`- **Evaluation result: ${failures.length === 0 ? 'PASS' : `FAIL (${failures.length} failed checks; the command exits unsuccessfully)`}**`);
    for (const failure of failures) {
      lines.push(`  - ${failure}`);
    }
  }
  lines.push('');

  lines.push('## Schema validity (independent of correctness)', '', '| feature | model | ok | refusal | provider error | schema invalid | content incomplete | refine failed | refused by gateway |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const [feature, model, group] of groupBy(records)) {
    const count = (status: CallRecord['status']) => group.filter(record => record.status === status).length;
    lines.push(`| ${feature} | ${model} | ${count('ok')} | ${count('refusal')} | ${count('provider_error')} | ${count('schema_invalid')} | ${count('content_incomplete')} | ${count('refine_failed')} | ${count('refused')} |`);
  }
  lines.push('');

  if (report.detailsLayers.length > 0) {
    lines.push('## Details: validation layers (all details calls)', '');
    lines.push('Layer 1 = provider and schema; layer 2 = content completeness (checked independently of refine); layer 3 = linguistic correctness (next section).', '');
    lines.push(`| model | calls | 1: schema-valid | 2: content complete | meanings with >= 2 examples | examples using a form of the word (diagnostic) | latency | within ${DETAILS_P95_TARGET_MS / 1000} s (PRD p95 target) | over production timeout |`, '| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const layers of report.detailsLayers) {
      lines.push(`| ${layers.model} | ${layers.calls} | ${pct(layers.schemaValid)} | ${pct(layers.contentComplete)} | ${pct(layers.meaningsWithExamples)} | ${pct(layers.examplesUsingLexeme)} | p50 ${ms(layers.latency.p50Ms)}, p95 ${ms(layers.latency.p95Ms)} | ${pct(layers.latency.withinTarget)} | ${pct(layers.overProductionTimeout)} |`);
    }
    lines.push('', 'Latency is measured on a small sample: a miss against the PRD target is reported as a failed check, not as a verdict on the design.', '');
    const incomplete = report.detailsContent.filter(row => row.content !== null && !row.content.complete);
    if (incomplete.length > 0) {
      lines.push('Incomplete content (layer 2):', '', ...incomplete.map(row => `- ${row.subject} [${row.model}]: ${row.content?.problems.join(', ') ?? ''}`), '');
    }
  }

  if (report.lookupMetrics.length > 0) {
    lines.push('## Lookup: linguistic correctness (automated; schema-valid outputs only can score)', '');
    for (const entry of report.lookupMetrics) {
      const m = entry.metrics;
      lines.push(`### ${entry.model} (${entry.variant})`, '');
      lines.push(`- completed cases: ${pct(entry.completeness)}; schema-valid rate: ${pct(m.okRate)}`);
      lines.push(`- lemma recall (Tier A): ${pct(m.tierALemmaRecall)}`);
      lines.push(`- reading recall: ${pct(m.readingRecall)} (not gated; golden lists include rare readings such as the vocative)`);
      lines.push(`- reading precision: ${pct(m.readingPrecision)} (unsupported or excessive readings lower it)`);
      lines.push(`- ambiguity coverage: ${pct(m.ambiguityCoverage)}`);
      lines.push(`- tag accuracy (missing readings count as wrong): ${pct(m.tagAccuracy)}; tag coverage ${pct(m.tagCoverage)}; correct when found ${pct(m.tagCorrectnessWhenFound)}`);
      lines.push(`- negatives: ${pct(m.negativeAccuracy)}; suggestions: ${pct(m.suggestionAccuracy)}; convention adherence (not gated): ${pct(m.conventionAdherence)}`);
      lines.push(`- repeat stability: ${pct(entry.stability)}; analyses with unlisted lemmas (manual review): ${m.extraAnalyses}`);
      for (const kind of ['completeness', 'schema', 'correctness'] as const) {
        lines.push(`- ${kind} gates: ${entry.gates.filter(gate => gate.kind === kind).map(gate => `${gate.name} ${gate.passed ? 'PASS' : 'FAIL'}`).join(', ')}`);
      }
      lines.push(`- latency (diagnostic): ${latencyText(entry.latency)}; without the first (cold) call: ${latencyText(entry.latencyWarm)}`);
      lines.push(`- cached input share (prompt caching effect): ${pct(entry.cacheReadShare)}`);
      lines.push(`- lookups slower than the ${report.timeouts.lookupMs / 1000} s production timeout: ${pct(entry.overProductionTimeout)}`);
      lines.push(`- confirmed invalid lemmas returned: ${m.invalidLemmaAnalyses}`);
      lines.push('');
    }
    const invalid = report.scores.flatMap(({ model, score }) => score.invalidAnalyses.map(analysis => `${score.itemId} [${model}]: ${analysis.lemma} (${analysis.pos}): confirmed invalid lemma`));
    if (invalid.length > 0) {
      lines.push('Linguistic errors: confirmed invalid (invented) lemmas:', '', ...invalid.map(line => `- ${line}`), '');
    }
    const combined = report.scores.filter(entry => entry.variant === 'combined' && entry.repetition === 1);
    const models = [...new Set(combined.map(entry => entry.model))];
    if (combined.length > 0) {
      const fraction = (numerator: number, denominator: number) => (denominator === 0 ? '–' : `${numerator}/${denominator}`);
      lines.push('### Per word (L = lemma recall, R = reading recall, P = reading precision, T = tags correct; ✗ = failed call)', '');
      lines.push(`| word | tier | ${models.join(' | ')} |`, `| --- | --- | ${models.map(() => '---').join(' | ')} |`);
      for (const itemId of [...new Set(combined.map(entry => entry.score.itemId))]) {
        const cells = models.map((model) => {
          const score = combined.find(entry => entry.model === model && entry.score.itemId === itemId)?.score;
          if (!score) {
            return 'not run';
          }
          if (!score.ok) {
            return '✗';
          }
          const special = score.negativeCorrect !== null ? ` neg ${score.negativeCorrect ? 'ok' : 'WRONG'}` : score.suggestionCorrect !== null ? ` sugg ${score.suggestionCorrect ? 'ok' : 'WRONG'}` : '';
          return `L ${fraction(score.requiredMatched, score.requiredTotal)} · R ${fraction(score.goldenReadingsFound, score.goldenReadingsTotal)} · P ${fraction(score.analysesSupported, score.analysesReturned)} · T ${fraction(score.tagReadingsCorrect, score.tagReadingsTotal)}${special}`;
        });
        const tier = combined.find(entry => entry.score.itemId === itemId)?.score.tier ?? '';
        lines.push(`| ${itemId} | ${tier} | ${cells.join(' | ')} |`);
      }
      lines.push('');
    }
    const extras = report.scores.flatMap(({ model, score }) => score.extras.map(extra => `${score.itemId} [${model}]: ${extra.lemma} (${extra.pos}${extra.discriminator ? ` ${extra.discriminator}` : ''})`));
    if (extras.length > 0) {
      lines.push('Analyses with unlisted lemmas (not classified as invented; review whether each is valid or the golden set is incomplete):', '', ...extras.map(extra => `- ${extra}`), '');
    }
  }

  if (report.detailsMetrics.length > 0) {
    lines.push('## Details: linguistic correctness (automated)', '');
    for (const metrics of report.detailsMetrics) {
      lines.push(`- ${metrics.model}: required-form recall ${pct(metrics.formRecall)}; v2-only forms (conditional, comparison) ${pct(metrics.v2FormRecall)}; absent-form checks ${pct(metrics.absentChecks)}; aspect partner ${pct(metrics.aspectPartnerAccuracy)}; meaning-count checks ${pct(metrics.meaningChecks)}`);
    }
    for (const score of report.detailsScores) {
      const v2 = score.v2FormRecall === null ? '' : `; v2-only forms ${pct(score.v2FormRecall)}${score.missingV2Forms.length > 0 ? ` (missing: ${score.missingV2Forms.join(', ')})` : ''}`;
      const absent = score.absentFormsOk === null ? '' : score.absentFormsOk ? '; absent forms ok' : `; UNEXPECTED forms: ${score.unexpectedForms.join(', ') || '(call failed)'}`;
      lines.push(`  - ${score.lexeme} [${score.model}]: ${score.ok ? '' : 'CALL FAILED; '}forms ${pct(score.formRecall)}${score.missingForms.length > 0 ? ` (missing: ${score.missingForms.join(', ')})` : ''}${v2}${absent}; aspect partner ${score.aspectPartnerCorrect === null ? 'not scored' : score.aspectPartnerCorrect ? 'ok' : 'WRONG'}; meanings ${score.meanings}${score.meaningsSufficient === false ? ' (too few)' : ''}`);
    }
    lines.push('');
  }

  const detailsCalls = records.filter(record => record.feature === 'details');
  if (detailsCalls.length > 0) {
    lines.push('### Details per call', '', '| lexeme | model | status | latency | over production timeout | output / limit | paradigm share of output (approx.) | meanings with >= 2 examples | cache read | cost |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const record of detailsCalls) {
      const usage = record.usage;
      const over = record.latencyMs > record.productionTimeoutMs ? `YES (> ${record.productionTimeoutMs / 1000} s)` : 'no';
      const share = paradigmShare(record.output);
      const content = report.detailsContent.find(row => row.subject === record.subject && row.model === record.model)?.content ?? null;
      lines.push(`| ${record.subject} | ${record.model} | ${record.status}${record.errorKind ? `/${record.errorKind}` : ''} | ${record.latencyMs} ms (timeout ${record.timeoutMs / 1000} s) | ${over} | ${usage ? usage.outputTokens : 'unknown'} / ${record.estimate.maxOutputTokens} | ${share === null ? 'n/a' : `${(share * 100).toFixed(0)}%`} | ${content ? pct(content.meaningsWithExamples) : 'n/a'} | ${usage ? usage.cachedInputTokens : 'unknown'} | ${usd(record.chargedCostMicroUsd)} (${record.accounting}) |`);
    }
    lines.push('');
  }

  lines.push('## Manual review pending (not scored automatically)', '');
  lines.push(`- Short translations: translations.csv (${report.translationRows.length} rows)`);
  lines.push(`- Details meanings and example sentences: details-review.csv (${report.detailsRows.length} rows)`);
  lines.push('');

  lines.push('## Tokens and cost per feature and model (ledger usage)', '', 'Token counts are what the gateway records in llm_usage: input, cached input, output (output includes reasoning). Cache-write and reasoning token breakdowns are not recorded there; the charged cost includes them.', '', '| feature | model | calls | avg input | avg cached | avg output | cost |', '| --- | --- | --- | --- | --- | --- | --- |');
  for (const [feature, model, group] of groupBy(records)) {
    const known = group.filter(record => record.usage !== null);
    lines.push(`| ${feature} | ${model} | ${group.length} | ${mean(known, r => r.usage?.inputTokens ?? 0)} | ${mean(known, r => r.usage?.cachedInputTokens ?? 0)} | ${mean(known, r => r.usage?.outputTokens ?? 0)} | ${usd(sum(group, r => r.chargedCostMicroUsd))} |`);
  }
  lines.push('');

  lines.push('## Cache accounting (caching configuration unchanged; from ledger token counts, cache writes not recorded)', '', '| feature | model | cache reads (tokens / cost) | plain input cost | output cost |', '| --- | --- | --- | --- | --- |');
  for (const [feature, model, group] of groupBy(records)) {
    const parts = group.flatMap(record => (record.usage ? [costBreakdown({ ...record.usage, cacheWrite30mTokens: 0, cacheWrite12hTokens: 0, reasoningTokens: 0 }, priceForModel(record.model))] : []));
    const total = (pick: (part: (typeof parts)[number]) => number) => parts.reduce((acc, part) => acc + pick(part), 0);
    lines.push(`| ${feature} | ${model} | ${total(p => p.cacheReadTokens)} / ${usd(total(p => p.cacheReadMicroUsd))} | ${usd(total(p => p.plainInputMicroUsd))} | ${usd(total(p => p.outputMicroUsd))} |`);
  }
  lines.push('');

  lines.push('## Truncation and output headroom', '', '| feature | model | truncated (incomplete) | timeouts | max output / limit | avg output / limit | latency (diagnostic) |', '| --- | --- | --- | --- | --- | --- | --- |');
  for (const [feature, model, group] of groupBy(records)) {
    const known = group.filter(record => record.usage !== null);
    const limit = group[0]?.estimate.maxOutputTokens ?? 0;
    const maxOutput = Math.max(0, ...known.map(record => record.usage?.outputTokens ?? 0));
    const warn = limit > 0 && maxOutput > limit * HEADROOM_WARNING ? ' ⚠ above 75%' : '';
    lines.push(`| ${feature} | ${model} | ${group.filter(record => record.errorKind === 'incomplete').length} | ${group.filter(record => record.errorKind === 'timeout').length} | ${maxOutput} / ${limit}${warn} | ${mean(known, r => r.usage?.outputTokens ?? 0)} / ${limit} | ${latencyText(latencyStats(group.map(record => record.latencyMs), 4000))} |`);
  }
  lines.push('');

  const lookups = withUsage.filter(record => record.feature === 'lookup' && record.variant === 'combined');
  const details = withUsage.filter(record => record.feature === 'details');
  if (lookups.length > 0) {
    lines.push('## Token-cap analysis (D-27 unchanged; cold calls, cache hits would not count)', '');
    const detailTokens = details.length > 0 ? mean(details, totalTokens) : null;
    for (const model of [...new Set(lookups.map(record => record.model))]) {
      const lookupTokens = mean(lookups.filter(record => record.model === model), totalTokens);
      const lookupsWith = (detailCount: number) => Math.max(0, Math.floor((DAILY_TOKENS_PER_USER - detailCount * (detailTokens ?? 0)) / Math.max(1, lookupTokens)));
      lines.push(`- lookup on ${model}: ~${lookupTokens} tokens per call; details: ~${detailTokens ?? 'n/a'} tokens per call`);
      if (detailTokens !== null) {
        const fullDay = DAILY_LOOKUPS_PER_USER * lookupTokens + DAILY_DETAILS_PER_USER * detailTokens;
        lines.push(`  - ${DAILY_LOOKUPS_PER_USER} lookups + ${DAILY_DETAILS_PER_USER} details = ${fullDay} tokens vs cap ${DAILY_TOKENS_PER_USER}: ${fullDay > DAILY_TOKENS_PER_USER ? 'the token cap binds before the count quotas' : 'the count quotas bind first'}`);
        lines.push(`  - lookups possible within the token cap: ${[0, 5, 10].map(count => `${lookupsWith(count)} with ${count} details`).join('; ')} (count quota ${DAILY_LOOKUPS_PER_USER})`);
      }
    }
    lines.push('');
  }

  const problems = records.filter(record => record.status !== 'ok' || record.warnings.length > 0);
  if (problems.length > 0) {
    lines.push('## Calls with problems or warnings', '');
    for (const record of problems) {
      lines.push(`- ${record.callId} [${record.model}] ${record.status}${record.errorKind ? `/${record.errorKind}` : ''}${record.refineReason ? ` (${record.refineReason})` : ''}${record.warnings.length > 0 ? `; warnings: ${record.warnings.join(', ')}` : ''}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

function toCsv(header: readonly string[], rows: readonly (readonly (string | number)[])[]): string {
  return [header.join(','), ...rows.map(row => row.map(csvCell).join(','))].join('\n');
}

/** Writes report.json, summary.md, translations.csv, details-review.csv into a new timestamped directory. */
export async function writeStageReport(report: StageReport, outputDir: string): Promise<string> {
  const directory = resolve(outputDir, `${report.startedAt.replaceAll(':', '-')}-${report.stage}`);
  await mkdir(directory, { recursive: true });
  const translations = toCsv(
    ['subject', 'model', 'variant', 'language', 'lemma', 'pos', 'translation', 'review_ok', 'review_note'],
    report.translationRows.map(row => [row.subject, row.model, row.variant, row.language, row.lemma, row.pos, row.translation, '', '']),
  );
  const details = toCsv(
    ['lexeme', 'model', 'meaning', 'translation', 'register', 'explanation', 'example_pl', 'example_translation', 'review_ok', 'review_note'],
    report.detailsRows.map(row => [row.lexeme, row.model, row.meaning, row.translation, row.register, row.explanation, row.examplePl, row.exampleTranslation, '', '']),
  );
  await writeFile(join(directory, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await writeFile(join(directory, 'summary.md'), `${formatSummary(report)}\n`, 'utf8');
  await writeFile(join(directory, 'translations.csv'), `${translations}\n`, 'utf8');
  await writeFile(join(directory, 'details-review.csv'), `${details}\n`, 'utf8');
  return directory;
}
