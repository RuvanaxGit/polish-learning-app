# LLM evaluation (Phase 3, steps 3.1–3.2)

Measures the draft prompts in `server/core/modules/llm/prompts/` against a golden
dataset of Polish forms before the gateway exists. Used to choose models
(DECISIONS OD-03), confirm Structured Outputs compatibility, and finalize the
prompt schemas.

**Live runs make paid OpenAI calls. They are disabled by default and run only
when the owner authorizes a specific stage.**

## Layout

| Path | What |
| --- | --- |
| `golden/morphology.ts` | Golden dataset, scored in tiers (A, A-amb, C, negative, suggestion). Draft: not yet reviewed by a native speaker |
| `golden/details.ts` | Details expectations: required key forms, v2-only forms (derived conditional, comparison), forms that must be absent, explicit aspect partners, minimum meanings. 19 lexemes including difficult cases for the paradigm mapper. Draft, pending review |
| `scoring.ts` | Lookup scoring: lemma recall, reading recall, reading precision, tag accuracy, ambiguity coverage; gates; latency stats |
| `details-scoring.ts` | Details scoring in three layers: schema validity (call status), content completeness (checked independently of refine), linguistic correctness (required/v2-only/absent forms, aspect partner, meaning count); latency against the PRD target |
| `canonical-tags-compat.test.ts` | Checks that the canonical tag convention (D-41) never contradicts a lookup golden expectation |
| `budget.ts`, `call.ts` | Cost guard and the single accounted call |
| `stages.ts`, `run-stage.ts` | Stage plans (smoke / pilot / full) and the sequential runner |
| `report.ts` | Writes `report.json`, `summary.md`, `translations.csv` to `eval-results/` (git-ignored) |
| `live/*.live.ts` | Paid entry points, one per stage (run with `vitest.eval.config.ts`) |
| `*.test.ts` | Offline checks, part of `pnpm test:unit`; a stub provider replaces OpenAI |

## Safety rules

- A stage runs only when `LLM_EVAL_LIVE` equals its name (`smoke`, `pilot`, or `full`). Any other value, including `true`, runs nothing. Set it in the shell for one run, not in `.env`.
- `pnpm test` and a bare `vitest` never include the live files (separate config).
- Every call is accounted:
  - **before the call**, the price must be known (unknown model = abort before any call), and the estimated cost must fit the remaining cap. The estimate is input at 2 characters per token (including the JSON schema) plus `max_output_tokens`, all priced as uncached input. The output part is a hard provider limit; **the input part is a heuristic, not an upper bound**.
  - **after the call**, the provider-reported usage is charged. If usage is unknown (timeout, network error), the estimate is charged and the stage stops.
  - The stage also stops if an actual cost exceeds its estimate, and on `insufficient_quota`, authentication, or bad-request errors.
  - If anything throws unexpectedly, the run ends, but the report still lists every completed call and its charged cost (`abortReason` in `report.json`).
- `maxRetries: 0`, `store: false`, per-prompt `max_output_tokens` and timeouts. Only golden-set words are sent.
- **The cap is an application-level estimate, not a hard spending limit.**
  - It depends on the price table in `server/core/modules/llm/infrastructure/model-prices.ts` (verify it before a run) and on the input heuristic.
  - A call that costs more than estimated is only detected after it has been billed, so the cap can be exceeded by that call's excess before the stage stops.
  - **The cap applies per execution.** Repeated runs each start from zero and are not summed. The cumulative limit is the provider-side project budget (DECISIONS OD-09), which must be configured first. Each run's spend is recorded in its `report.json` / `summary.md`.
- A run starts only if the sum of every planned call's estimate fits the cap (`plan_exceeds_cap` otherwise, zero calls). There are no automatic retries.
- Model-selection gates fail unless every planned case of that model and variant was executed (`run_complete`). An interrupted or capped run can't pass.
- Gates are grouped by kind:
  - **completeness**
  - **schema validity**: a schema-valid answer is not "correct"
  - **linguistic correctness**: lemma recall, ambiguity coverage, reading precision, tag accuracy

  Reading recall and convention adherence are reported, not gated. Lookup latency is a diagnostic (p50, p95, share within 4 s), not a gate.
- Fair model comparison: fast models get identical inputs, and the order alternates per word. The first (cold-cache) call and the cached-input share are reported separately.
- Lookup calls use an **evaluation-only 30 s timeout** so slow calls complete and get measured. The production prompt timeout (10 s) is unchanged. The report counts lookups slower than 10 s, including successful ones.
- **Exit status (pilot, details, full):** the command fails on any failed mandatory check: an incomplete or stopped run, any failed gate, failed details calls (including `content_incomplete`), or missed details targets: content completeness 100% (every meaning has at least 2 distinct examples, minimum paradigm present), form recall ≥ 90%, v2-only form recall ≥ 90%, absent-form checks 100%, aspect partners 100%, meaning checks 100%, details p95 latency ≤ 15 s (PRD target), and no details call over the 30 s production timeout. The latency check is reported per model; on a small sample it is a signal, not a verdict on the design. The report is written first, so it is kept either way. The smoke stage checks only that every call succeeds.
- **Details layers** are reported separately: (1) schema validity, (2) content completeness, (3) linguistic correctness. `content_incomplete` is its own call status, distinct from schema and provider failures.
- Confirmed invented lemmas (golden `invalidLemmas`, recorded case by case) are reported as linguistic errors. Other unlisted lemmas stay unclassified, for manual review.
- Cache reads and cache writes (tokens, cost, and the write premium over the input rate) are reported separately.
- Runs never resume or reuse earlier results: each execution makes all its planned calls with identical settings.
- Translations and example sentences are **manual review** (`translations.csv`, `details-review.csv`). They are never scored automatically.

| Stage | Calls | Cap (max; `LLM_EVAL_CAP_USD` can only lower it) |
| --- | --- | --- |
| smoke | 3: lookup `psa` (ru), short translation `pies` (uk), details `pies` (ru) | $0.25 |
| pilot | 29 words (8 ambiguous) × each fast model, interleaved, plus 6 details (iść, pójść, mieć, bać się, dobry, zamek) × each detail model | $1.00 |
| details | v2 (default): 19 golden details lexemes × each detail model, models alternating per lexeme; v1 (`LLM_EVAL_DETAILS_PROMPT=v1`): the original 6 × each detail model. Evaluation-only 90 s timeout | $0.25 (a v2 run on two models needs a higher cap: owner decision) |
| full | all words × 2 repetitions × fast models, split variant, uk/en translations, 10 details × detail models | $3.00 (requires owner approval after the pilot) |

## Running a stage (owner only)

PowerShell, smoke test:

```powershell
$env:OPENAI_API_KEY = '<your key>'            # or keep it in your local .env
$env:LLM_EVAL_FAST_MODELS = 'gpt-6-luna'      # comma-separated, must be in the price table
$env:LLM_EVAL_DETAIL_MODELS = 'gpt-6.1-terra'
$env:LLM_EVAL_LIVE = 'smoke'
pnpm eval:smoke
Remove-Item Env:LLM_EVAL_LIVE
```

The same for `pilot` / `details` / `full` with `pnpm eval:pilot` / `pnpm eval:details` / `pnpm eval:full` and the matching `LLM_EVAL_LIVE` value.
Optional: `LLM_EVAL_CAP_USD` (lower cap), `LLM_EVAL_OUTPUT_DIR` (default `eval-results`), `LLM_EVAL_DETAILS_PROMPT` (`v2` default, or `v1` to reproduce earlier details results).
`LLM_EVAL_DETAILS_LEXEMES` (details stage only): a comma-separated subset of the golden details lemmas, run in the given order (e.g. `zamek,iść,dobry,bać się,drzwi,móc`). Any lemma outside the golden set is a configuration error, so nothing else can be sent. Combine with a lower `LLM_EVAL_CAP_USD` for a run-specific cap.

Without `LLM_EVAL_LIVE` set to the stage name, the command reports the test as skipped and makes no calls.
