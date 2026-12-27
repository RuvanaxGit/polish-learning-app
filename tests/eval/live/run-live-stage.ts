import { createDatabaseClient } from '../../../server/core/db/client';
import { createDrizzleLlmStore } from '../../../server/core/modules/llm/index';
import { resetLlmAndDictionaryTables } from '../../support/reset-database';
import { requireTestDatabaseUrl } from '../../support/test-database';
import { EvalConfigError, isStageAuthorized } from '../config';
import type { EvalConfig } from '../config';
import { createEvalGateway } from '../gateway';
import { formatSummary, writeStageReport } from '../report';
import { runStage } from '../run-stage';
import type { StageReport } from '../run-stage';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Makes PAID OpenAI calls, through the production LLM gateway as a system job
 * (user_id NULL; D-50). Only reached when the stage is explicitly authorized:
 * the entry point checks LLM_EVAL_LIVE, and this function checks it again
 * before it touches the database or builds the gateway.
 *
 * Runs against the *_test database: its LLM and dictionary tables are reset
 * first (live-connection identity check), so the cache is cold and every
 * planned call is made. The run's ledger rows stay until the next test run
 * resets the database; report.json is the durable record. E2E refuses to start
 * while they are there (D-61): run the integration tests first.
 */
export async function runLiveStage(config: EvalConfig, env: Env = process.env): Promise<Readonly<{ report: StageReport; directory: string }>> {
  if (!isStageAuthorized(config.stage, env)) {
    throw new EvalConfigError(`Live stage "${config.stage}" is not authorized: LLM_EVAL_LIVE must name it`);
  }
  const client = createDatabaseClient({ url: requireTestDatabaseUrl(env), poolMax: 2 });
  try {
    await resetLlmAndDictionaryTables(client.db);
    const gateway = createEvalGateway({
      store: createDrizzleLlmStore(client.db),
      mode: { kind: 'live', apiKey: config.apiKey },
      capMicroUsd: config.capMicroUsd,
    });
    const report = await runStage(config.stage, config, { gateway });
    const directory = await writeStageReport(report, config.outputDir);
    console.info(`${formatSummary(report)}\nReport written to ${directory}`);
    return { report, directory };
  }
  finally {
    await client.close();
  }
}
