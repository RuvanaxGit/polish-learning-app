import { describe, expect, it } from 'vitest';
import { isStageAuthorized, parseEvalConfig } from '../config';
import { evaluationFailures } from '../exit-status';
import { runLiveStage } from './run-live-stage';

// Stage 3: full evaluation, PAID (cap $3, application-level estimate).
// Requires explicit owner approval after the pilot; skipped unless LLM_EVAL_LIVE=full.
// The report is written before the checks; any failed mandatory check fails the command.
describe.skipIf(!isStageAuthorized('full', process.env))('live evaluation: full (paid)', () => {
  it('completes within the cap and passes every mandatory check', async () => {
    const { report, directory } = await runLiveStage(parseEvalConfig('full', process.env));
    expect(report.spentMicroUsd).toBeLessThanOrEqual(report.capMicroUsd);
    expect(evaluationFailures(report), `failed checks (report: ${directory})`).toEqual([]);
  }, 60 * 60_000);
});
