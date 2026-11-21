# LLM evaluation (Phase 3)

Measures the frozen prompts in `server/core/modules/llm/prompts/` against a
golden dataset of Polish forms. Used in steps 3.1–3.2 to choose the models
(D-42) and freeze the prompts (D-43). Since step 3.10 (D-50) every call runs
**through the production LLM gateway** as a system job (`user_id NULL`), with
reservation, budget check, settlement, and a row in `llm_usage`, exactly like
an app request. There is no direct provider path any more: the llm module
exports no constructor for a real provider, so the harness can only ask
`createLlmModule` for a module.

**Live runs make paid OpenAI calls. They are disabled by default and run only
when the owner authorizes a specific stage. Agents never run them (D-38/D-50).**

## Layout

| Path | What |
| --- | --- |
| `golden/morphology.ts` | Golden dataset, scored in tiers (A, A-amb, C, negative, suggestion). Draft: not yet reviewed by a native speaker |
| `golden/details.ts` | Details expectations: required key forms, v2-only forms (derived conditional, comparison), forms that must be absent, explicit aspect partners, minimum meanings. 19 lexemes including difficult cases for the paradigm mapper. Draft, pending review |
| `scoring.ts` | Lookup scoring: lemma recall, reading recall, reading precision, tag accuracy, ambiguity coverage; gates; latency stats |
| `details-scoring.ts` | Details scoring in three layers: schema validity (call status), content completeness (checked independently of refine), linguistic correctness (required/v2-only/absent forms, aspect partner, meaning count); latency against the PRD target |
| `canonical-tags-compat.test.ts` | Checks that the canonical tag convention (D-41) never contradicts a lookup golden expectation |
| `gateway.ts` | The evaluation gateway: one llm module per model, system-job context, stage cap as the gateway's global budget, and a recording layer over the ledger store |
| `budget.ts`, `call.ts` | The harness's own cost guard, and the single accounted call through the gateway |
| `stages.ts`, `run-stage.ts` | Stage plans (smoke / pilot / details / full) and the sequential runner |
| `report.ts` | Writes `report.json`, `summary.md`, `translations.csv`, `details-review.csv` to `eval-results/` (git-ignored) |
| `live/*.live.ts`, `live/run-live-stage.ts` | Paid entry points, one per stage (run with `vitest.eval.config.ts`) |
| `*.test.ts` | Offline checks, part of `pnpm test:unit`: the real gateway with a stub or fake provider and an in-memory ledger. `paid-call-safety.test.ts` locks the paid-call invariants |

The PostgreSQL path (ledger rows, the store's budget refusal) is covered by `tests/integration/eval-gateway.test.ts`, with the fake provider.

## What is evaluated

Only production features, through the unchanged gateway (owner decision, 2026-11-21):

- **lookup** (combined analysis + translation, `lookup-1-draft.2`)
- **short translation** (`short-translation-1-draft.1`)
- **details v2** (`details-2-*-draft.2`, variant by part of speech)

The split variant (`lookup-analysis-only`) and details v1 were research runs in step 3.2. Their prompt files and offline prompt tests stay, frozen, but the harness no longer runs them. Calls use the **production timeouts** (10 s lookup and short translation, 30 s details): a slower call is recorded as a timeout, and the report counts it as over the production timeout.

## Safety rules

- **Explicit opt-in:** a stage runs only when `LLM_EVAL_LIVE` equals its name (`smoke`, `pilot`, `details`, or `full`). Any other value, including `true`, runs nothing. Set it in the shell for one run, not in `.env`. `runLiveStage` checks it again before it touches the database or builds the gateway.
- **Separate config:** `pnpm test` and a bare `vitest` never include the live files (`vitest.eval.config.ts`).
- **Offline never goes live:** offline runs use the `fake` or `stub` mode. These modes never read `LLM_PROVIDER` or `OPENAI_API_KEY`, so a developer's `.env` can't turn them into paid calls (tested with a fetch spy).
- **The `_test` database:** a live stage runs against the `*_test` database. Its LLM and dictionary tables are reset first, behind the live-connection identity check, so the cache is cold and every planned call is made. The run's ledger rows stay until the next test run resets the database; `report.json` is the durable record.
- **Repetitions are fresh calls:** each repetition of a lookup gets its own cache key through the cache-only `morphRevision` field (plan R2-3). The model payload is unchanged.
- **Two independent cost limits:**
  - **The gateway** (authoritative): the stage cap is the gateway's global daily and monthly budget for the run. Every reservation is checked under the ledger lock and refused (`refused_budget`) before the provider is called if it would exceed the cap.
  - **The harness guard** (stricter, per execution):
    - **Before each call,** the price must be known (unknown model = abort before any call), and the gateway's own estimate must fit the remaining cap. The estimate is input at 2 characters per token (including the JSON schema) plus `max_output_tokens`, all priced as uncached input. The output part is a hard provider limit; **the input part is a heuristic, not an upper bound**.
    - **After each call,** the harness counts what the gateway charged in the ledger: actual cost from reported usage, or the estimate when usage is unknown (timeout, network error, unpriceable usage). The stage stops then, and also when an actual cost exceeds its estimate, on `insufficient_quota`, authentication, or bad-request errors, on a gateway refusal, and on a settlement failure (the row stays `reserved` at its estimate).
- **Nothing is lost on errors:** a gateway or provider failure is recorded with its charge, and the stage stops. If anything else throws, the run ends, but the report still lists every completed call (`abortReason`).
- **Request settings:** `maxRetries: 0`, `store: false`, per-prompt `max_output_tokens` and production timeouts. Only golden-set words are sent.
- **The cap is an application-level estimate, not a hard spending limit:**
  - It depends on the price table in `server/core/modules/llm/infrastructure/model-prices.ts` (verify it before a run) and on the input heuristic.
  - A call that costs more than estimated is only detected after it has been billed, so the cap can be exceeded by that call's excess before the stage stops.
  - The harness cap applies per execution; the gateway budget covers the run's ledger, which is reset at the start. The cumulative limit is the provider-side project budget (DECISIONS OD-09), which must be configured first.
- **The whole plan must fit:** a run starts only if the sum of every planned call's estimate fits the cap (`plan_exceeds_cap` otherwise, zero calls). There are no automatic retries.
- **Gates need a complete run:** model-selection gates fail unless every planned case of that model was executed (`run_complete`). An interrupted or capped run can't pass.
- **Gate kinds:**
  - **completeness**
  - **schema validity:** a schema-valid answer is not "correct"
  - **linguistic correctness:** lemma recall, ambiguity coverage, reading precision, tag accuracy

  Reading recall and convention adherence are reported, not gated. Lookup latency is a diagnostic (p50, p95, share within 4 s), not a gate.
- **Fair model comparison:** fast models get identical inputs, and the order alternates per word.
- **Exit status (pilot, details, full):** the command fails on any failed mandatory check:
  - an incomplete or stopped run
  - any failed gate
  - failed details calls (including `content_incomplete`)
  - missed details targets: content completeness 100% (every meaning has at least 2 distinct examples, minimum paradigm present), form recall ≥ 90%, v2-only form recall ≥ 90%, absent-form checks 100%, aspect partners 100%, meaning checks 100%
  - details p95 latency above 15 s (PRD target)

  The report is written first, so it is kept either way. The smoke stage checks only that every call succeeds.
- **Reported, not scored:** translations and example sentences are **manual review** (`translations.csv`, `details-review.csv`).

### What the gateway path does not report

These were visible to the direct-provider harness and are not passed through the gateway:

- refine warnings
- refine's detailed rejection reason (the category is kept: `content_incomplete`, `refine_invalid`)
- cache-write and reasoning token counts (the ledger records input, cached input, and output; the charged cost includes everything)
- the difference between an adapter-level and a gateway-level schema failure (both are `schema_invalid`)

## Stages

| Stage | Calls | Cap (max; `LLM_EVAL_CAP_USD` can only lower it) |
| --- | --- | --- |
| smoke | 3: lookup `psa` (ru), short translation `pies` (uk), details `pies` (ru) | $0.25 |
| pilot | 29 words (8 ambiguous) × each fast model, interleaved, plus 6 details (iść, pójść, mieć, bać się, dobry, zamek) × each detail model | $1.00 |
| details | 19 golden details lexemes × each detail model, models alternating per lexeme | $0.25 (a run on two models needs a higher cap: owner decision) |
| full | all words × 2 repetitions × fast models, uk/en translations, 10 details × detail models | $3.00 (requires owner approval after the pilot) |

## Running a stage (owner only)

Requires the Docker database (`TEST_DATABASE_URL`, a `*_test` database on an approved host) and a provider-side spending cap.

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
Optional: `LLM_EVAL_CAP_USD` (lower cap), `LLM_EVAL_OUTPUT_DIR` (default `eval-results`).
`LLM_EVAL_DETAILS_LEXEMES` (details stage only): a comma-separated subset of the golden details lemmas, run in the given order (e.g. `zamek,iść,dobry,bać się,drzwi,móc`). Any lemma outside the golden set is a configuration error, so nothing else can be sent. Combine with a lower `LLM_EVAL_CAP_USD` for a run-specific cap.
`LLM_EVAL_DETAILS_PROMPT` was removed in step 3.10; setting it is a configuration error.

Without `LLM_EVAL_LIVE` set to the stage name, the command reports the test as skipped and makes no calls.
