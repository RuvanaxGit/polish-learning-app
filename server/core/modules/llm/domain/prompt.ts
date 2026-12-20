import type { ZodType } from 'zod';

export type LlmFeature = 'lookup' | 'short_translation' | 'details';
export type ModelTier = 'fast' | 'detail';
export type QuotaBucket = 'lookup' | 'details';

/**
 * Why refine rejected an output. `invalid`: the content breaks a rule (wrong
 * input form, inconsistent data). `incomplete`: well-formed but missing
 * required content (e.g. a meaning with fewer than 2 examples, D-40). Both are
 * distinct from schema and provider failures. Absent means `invalid`.
 */
export type RefineFailureCategory = 'invalid' | 'incomplete';

export type RefineResult<O>
  = | Readonly<{ ok: true; value: O; warnings: readonly string[] }>
    | Readonly<{ ok: false; reason: string; category?: RefineFailureCategory; warnings: readonly string[] }>;

/**
 * A versioned prompt (ARCHITECTURE.md 9.6). Changing `instructions`, `schema`,
 * or `refine` requires a new `version`, because the version is part of the
 * cache key.
 *
 * `schema` is model-facing: object root, every property required (nullable
 * where absent), no transforms or refinements. Business rules and limits live
 * in `refine`, which runs after Zod validation and before anything is cached.
 * `refine` may return a different, normalized shape `R` (the cached value);
 * by default it returns the model-facing shape.
 */
export interface PromptDefinition<I, O, R = O> {
  readonly feature: LlmFeature;
  readonly version: string;
  readonly modelTier: ModelTier;
  readonly quotaBucket: QuotaBucket;
  /** Model-visible name of the structured output format. */
  readonly schemaName: string;
  readonly instructions: string;
  readonly schema: ZodType<O>;
  /** Includes reasoning tokens; also the output part of the cost estimate. */
  readonly maxOutputTokens: number;
  readonly timeoutMs: number;
  /** User-derived values only ever travel as JSON data (AGENTS.md security rule 7). */
  toModelInput(input: I): string;
  refine(output: O, input: I): RefineResult<R>;
}
