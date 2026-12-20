import { describe, expect, it } from 'vitest';
import { isStageAuthorized, parseEvalConfig } from '../config';
import { evaluationFailures } from '../exit-status';
import { runLiveStage } from './run-live-stage';

// Stage 2: pilot (29 words x fast models + 6 details), PAID. Skipped unless LLM_EVAL_LIVE=pilot.
// The report is written before the checks, so it is kept even when the command fails.
// Any failed mandatory check (incomplete run, gates, details targets) fails the command.
describe.skipIf(!isStageAuthorized('pilot', process.env))('live evaluation: pilot (paid)', () => {
  it('completes within the cap and passes every mandatory check', async () => {
    const { report, directory } = await runLiveStage(parseEvalConfig('pilot', process.env));
    expect(report.spentMicroUsd).toBeLessThanOrEqual(report.capMicroUsd);
    expect(evaluationFailures(report), `failed checks (report: ${directory})`).toEqual([]);
  }, 30 * 60_000);
});
