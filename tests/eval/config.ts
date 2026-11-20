import { z } from 'zod';
import { usdToMicroUsd } from '../../server/core/modules/llm/index';
import { detailsExpectations } from './golden/details';

export const stageNames = ['smoke', 'pilot', 'details', 'full'] as const;
export type StageName = typeof stageNames[number];

/**
 * Details prompt generation (D-40). v2 is the candidate and the default; v1 is
 * kept so earlier results can be reproduced and compared (owner 2026-11-17).
 */
export const detailsGenerations = ['v1', 'v2'] as const;
export type DetailsGeneration = typeof detailsGenerations[number];

/**
 * Evaluation-only timeout for lookup calls (owner decision 2026-11-16), so slow
 * calls complete and their latency is measured. The production prompt timeout
 * (10 s) is unchanged and reported alongside.
 */
export const EVAL_LOOKUP_TIMEOUT_MS = 30_000;

/**
 * Evaluation-only timeout for details calls in the details-only stage (owner
 * decision 2026-11-17). The production details timeout (30 s) is unchanged.
 */
export const EVAL_DETAILS_TIMEOUT_MS = 90_000;

/** Maximum application-level cap per stage (USD). LLM_EVAL_CAP_USD can only lower it. */
export const STAGE_MAX_CAP_USD: Readonly<Record<StageName, number>> = { smoke: 0.25, pilot: 1, details: 0.25, full: 3 };

export type EvalConfig = Readonly<{
  stage: StageName;
  apiKey: string;
  fastModels: readonly string[];
  detailModels: readonly string[];
  capMicroUsd: number;
  outputDir: string;
  detailsGeneration: DetailsGeneration;
  /**
   * Optional subset of the details stage (owner 2026-11-18: a 6-lexeme details
   * smoke run). Golden lemmas only, so nothing outside the golden set is sent.
   */
  detailsLexemes?: readonly string[];
}>;

/**
 * Live calls are disabled by default. A stage runs only when LLM_EVAL_LIVE
 * names exactly that stage (e.g. LLM_EVAL_LIVE=smoke), so authorizing one stage
 * never authorizes another.
 */
export function isStageAuthorized(stage: StageName, env: Readonly<Record<string, string | undefined>>): boolean {
  return env.LLM_EVAL_LIVE === stage;
}

const modelList = z.string()
  .transform(value => value.split(',').map(entry => entry.trim()).filter(entry => entry !== ''))
  .pipe(z.array(z.string().regex(/^[\w.:-]{1,64}$/u, 'model ids may contain letters, digits, ".", ":", "_", "-"')).min(1, 'at least one model is required').max(3, 'at most 3 models'));

const envSchema = z.object({
  OPENAI_API_KEY: z.string().trim().min(1, 'is required'),
  LLM_EVAL_FAST_MODELS: modelList,
  LLM_EVAL_DETAIL_MODELS: modelList,
  LLM_EVAL_CAP_USD: z.coerce.number().positive().optional(),
  LLM_EVAL_OUTPUT_DIR: z.string().trim().min(1).default('eval-results'),
  LLM_EVAL_DETAILS_PROMPT: z.enum(detailsGenerations).default('v2'),
  LLM_EVAL_DETAILS_LEXEMES: z.string()
    .transform(value => value.split(',').map(entry => entry.trim().normalize('NFC')).filter(entry => entry !== ''))
    .pipe(z.array(z.string()).min(1, 'at least one lemma is required')
      .refine(lemmas => new Set(lemmas).size === lemmas.length, 'duplicate lemmas')
      .refine(lemmas => lemmas.every(lemma => detailsExpectations.some(entry => entry.lexeme.lemma === lemma)), 'only golden details lemmas are allowed'))
    .optional(),
});

export class EvalConfigError extends Error {
  override readonly name = 'EvalConfigError';
}

/** Error messages name variables, never their values (the key is a secret). */
export function parseEvalConfig(stage: StageName, env: Readonly<Record<string, string | undefined>>): EvalConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const details = result.error.issues.map(issue => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ');
    throw new EvalConfigError(`Invalid evaluation configuration. ${details}`);
  }
  const maxCap = STAGE_MAX_CAP_USD[stage];
  const capUsd = Math.min(result.data.LLM_EVAL_CAP_USD ?? maxCap, maxCap);
  return {
    stage,
    apiKey: result.data.OPENAI_API_KEY,
    fastModels: result.data.LLM_EVAL_FAST_MODELS,
    detailModels: result.data.LLM_EVAL_DETAIL_MODELS,
    capMicroUsd: usdToMicroUsd(capUsd),
    outputDir: result.data.LLM_EVAL_OUTPUT_DIR,
    detailsGeneration: result.data.LLM_EVAL_DETAILS_PROMPT,
    ...(result.data.LLM_EVAL_DETAILS_LEXEMES ? { detailsLexemes: result.data.LLM_EVAL_DETAILS_LEXEMES } : {}),
  };
}
