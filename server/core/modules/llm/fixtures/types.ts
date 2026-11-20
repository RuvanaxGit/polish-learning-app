/**
 * A reviewed provider output, replayed by the fake provider (step 3.5) and by
 * offline tests. `output` is the model-facing shape (before refine), so it goes
 * through the same schema validation and refine step as a live response.
 */
export type LlmFixture<I, O> = Readonly<{
  /** Golden item id or lemma. */
  id: string;
  model: string;
  /** Prompt version the output was recorded with (it may predate the current version). */
  recordedPromptVersion: string;
  recordedAt: string;
  /** Local evaluation report the output came from (git-ignored, not needed at runtime). */
  source: string;
  input: I;
  output: O;
}>;
