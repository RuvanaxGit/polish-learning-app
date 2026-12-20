import { DETAILS_P95_TARGET_MS } from './details-scoring';
import type { StageReport } from './run-stage';

// Mandatory checks for a pilot or full evaluation. Any failure must make the
// evaluation command exit unsuccessfully (the reports are written before the
// check, so they are always kept).

/** Details targets from the approved pilot plan, plus the v2 layers (D-40). */
export const DETAILS_TARGETS = {
  formRecall: 0.9,
  /** Forms only v2 provides (derived conditional, comparison). */
  v2FormRecall: 0.9,
  absentChecks: 1,
  aspectPartnerAccuracy: 1,
  meaningChecks: 1,
  /** Layer 2: every schema-valid details output must be complete (PRD US-05: 2-5 examples per meaning). */
  contentComplete: 1,
} as const;

function percent(value: number | null): string {
  return value === null ? 'n/a' : `${(value * 100).toFixed(1)}%`;
}

/** Returns every failed mandatory check; an empty list means the run passed. */
export function evaluationFailures(report: StageReport): string[] {
  const failures: string[] = [];
  if (report.abortReason) {
    failures.push(`aborted: ${report.abortReason}`);
  }
  if (report.stopReason) {
    failures.push(`stopped: ${report.stopReason}`);
  }
  if (report.skippedSteps > 0) {
    failures.push(`incomplete: ${report.skippedSteps} of ${report.plannedSteps} planned steps skipped`);
  }

  for (const entry of report.lookupMetrics) {
    for (const gate of entry.gates.filter(candidate => !candidate.passed)) {
      failures.push(`${entry.model} (${entry.variant}) ${gate.kind} gate ${gate.name}: ${percent(gate.actual)} < ${percent(gate.threshold)}`);
    }
  }

  // Layer 1 (schema validity) and refine rejections, per call.
  const detailsRecords = report.records.filter(record => record.feature === 'details');
  for (const record of detailsRecords.filter(candidate => candidate.status !== 'ok')) {
    failures.push(`details ${record.subject} [${record.model}]: ${record.status}${record.errorKind ? `/${record.errorKind}` : ''}${record.refineReason ? ` (${record.refineReason})` : ''}`);
  }

  // Layer 2 (content completeness), checked independently of refine, and latency.
  for (const layers of report.detailsLayers) {
    if (layers.contentComplete.denominator > 0 && (layers.contentComplete.value ?? 0) < DETAILS_TARGETS.contentComplete) {
      failures.push(`details ${layers.model} content_complete: ${percent(layers.contentComplete.value)} < ${percent(DETAILS_TARGETS.contentComplete)}`);
    }
    // PRD target, reported as a failed check; a small sample alone is not a verdict on the design (owner 2026-11-17).
    if (layers.latency.p95Ms !== null && layers.latency.p95Ms > DETAILS_P95_TARGET_MS) {
      failures.push(`details ${layers.model} latency p95 ${layers.latency.p95Ms} ms > PRD target ${DETAILS_P95_TARGET_MS} ms`);
    }
    if (layers.overProductionTimeout.numerator > 0) {
      failures.push(`details ${layers.model} over the production timeout: ${layers.overProductionTimeout.numerator} of ${layers.overProductionTimeout.denominator} calls`);
    }
  }

  // Layer 3 (linguistic correctness against the golden set).
  for (const metrics of report.detailsMetrics) {
    const below = (name: string, value: number | null, target: number) => {
      if (value === null || value < target) {
        failures.push(`details ${metrics.model} ${name}: ${percent(value)} < ${percent(target)}`);
      }
    };
    below('form_recall', metrics.formRecall.value, DETAILS_TARGETS.formRecall);
    if (metrics.v2FormRecall.denominator > 0) {
      below('v2_form_recall', metrics.v2FormRecall.value, DETAILS_TARGETS.v2FormRecall);
    }
    if (metrics.absentChecks.denominator > 0) {
      below('absent_forms', metrics.absentChecks.value, DETAILS_TARGETS.absentChecks);
    }
    if (metrics.aspectPartnerAccuracy.denominator > 0) {
      below('aspect_partner_accuracy', metrics.aspectPartnerAccuracy.value, DETAILS_TARGETS.aspectPartnerAccuracy);
    }
    if (metrics.meaningChecks.denominator > 0) {
      below('meaning_checks', metrics.meaningChecks.value, DETAILS_TARGETS.meaningChecks);
    }
  }
  return failures;
}
