import { describe, expect, it } from 'vitest';
import { isStageAuthorized, parseEvalConfig } from '../config';
import { evaluationFailures } from '../exit-status';
import { runLiveStage } from './run-live-stage';

// Details-only stage (owner decision 2026-11-17): the 6 pilot details on each
// detail model, evaluation-only 90 s timeout, cap $0.25. PAID; skipped unless
// LLM_EVAL_LIVE=details. The report is written before the checks.
describe.skipIf(!isStageAuthorized('details', process.env))('live evaluation: details (paid)', () => {
  it('completes within the cap and passes every mandatory check', async () => {
    const { report, directory } = await runLiveStage(parseEvalConfig('details', process.env));
    expect(report.spentMicroUsd).toBeLessThanOrEqual(report.capMicroUsd);
    expect(evaluationFailures(report), `failed checks (report: ${directory})`).toEqual([]);
  }, 20 * 60_000);
});
