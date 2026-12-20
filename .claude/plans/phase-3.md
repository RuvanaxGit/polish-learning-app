# Phase 3 — Dictionary & LLM Integration: implementation plan

Status: **historical. Revision 2 was approved (D-36) and fully implemented (steps 3.0–3.10); Phase 3 is accepted by the owner.** Later changes are recorded in `docs/DECISIONS.md`; notably, D-51 moved `ts-fsrs` and FSRS review from Phase 5 into Phase 4 (plan `.claude/plans/phase-4.md`). Revision 2 answers the six review points and replaces the implementation sequence. The base plan (revision 1, below it) still applies wherever revision 2 doesn't override it; overridden sections are marked **⟶ R2**.
Legend: **[A D-xx]** = existing approved decision · **[P-n]** = new proposal needing owner approval · **[C-n]** = contradiction found between docs and implementation.

---

# Revision 2

## R2-1. Language-independent analysis vs. language-dependent translation

**Stores and keys**

| Store | Key | Language | Written by | Read |
| --- | --- | --- | --- | --- |
| `morph_lookups` + `morph_lookup_results` (+ `lexemes`, `word_forms`) | `(form_key, provider, provider_version)` | **independent** | first projection of a `lookup` output ("adoption") | every lookup, first |
| `lexeme_translations` | `(lexeme_id, language)` | **dependent** | `lookup` output (insert-if-absent, adopted lexemes only) or `short_translation` output | every lookup, second |
| `llm_cache` · `lookup` | form key + morph revision, language, prompt version, model | dependent (the combined call also returns translations) | gateway | only on a morph miss |
| `llm_cache` · `short_translation` | sorted lexeme natural keys + their revisions, language, version, model | dependent | gateway | only for missing or invalidated translations |
| `llm_cache` · `details` | lexeme natural key, language, version, model | dependent | gateway | every details request (no projection) |

**Invariants**
- **I1.** A form has at most one active analysis set per provider version: its morph row. The first `lookup` output projected for it is *adopted* (`morph_lookups.llm_cache_id`). Later outputs for that form, in any language, never change the adopted analyses.
- **I2.** A `lookup` output that arrives after another output was adopted for the form contributes only translations: only for lexemes in the adopted set (matched by natural key through the same `deriveDiscriminator`), and only insert-if-absent.
- **I3.** A stored translation is never overwritten by LLM output unless it is a tombstone (R2-3). First writer wins, and every user sees the same text.
- **I4.** Answers come from projections. `llm_cache` is consulted only for what the projections lack, and it is the raw record that lets a failed projection be rebuilt at no LLM cost (P-1).
- **I5.** Changing the translation language never triggers an analysis call. A search makes **at most one** charged call: `lookup` for a cold form, or `short_translation` for missing translations of a warm form. Both use the lookup bucket.

**Scenarios** (provider calls / charge)

| # | Scenario | Provider calls | Charged |
| --- | --- | --- | --- |
| 1 | ru user, cold `psa` | 1 `lookup`(ru): adopts analyses, writes `pies`/ru | 1 lookup |
| 2 | uk user, `psa` later | analyses from projection (`cache_hit` row), 1 `short_translation`({pies}, uk) | 1 lookup |
| 3 | another uk user, `psa` | 0 (`cache_hit`) | 0 |
| 4 | user switches to en, searches cold `psy` (lexeme `pies` known) | 1 `lookup`(en): adopts `psy`; `pies`/en inserted if absent | 1 lookup |
| 5 | ru + uk users, same cold form, same moment | 2 `lookup` calls (different keys); one adopted; the other contributes translations for adopted lexemes (I2) | 1 each (accepted; rare) |
| 6 | details `pies` in ru, user switches to uk, details again | 1 `details`(ru), 1 `details`(uk) | 1 details each |
| 7 | projection transaction failed after a successful call | next request **in the same language**: morph miss → `llm_cache` hit → re-project; other language: new call | 0 / 1 |
| 8 | `lookup` prompt version bump | forms re-analyzed on demand under the new version; stored translations stay (I3); refreshing translations broadly is an explicit operator revision bump (R2-3) | per form |

The combined analysis+translation call stays as decided (ARCH §6.2, one round trip). The R2-5 eval measures it against a split variant (analysis-only + `short_translation`). The split would make the `lookup` cache language-independent, but it doubles cold-path calls, which means fewer searches within the approved per-user count. It comes back as a proposal only if it is clearly better.

## R2-2. Single-flight and accounting

**C-15 (new):** ARCH §9.3 (and revision 1 §7.1) check the kill switch **before** the cache read, which would refuse *cached* content while disabled. That contradicts PRD US-12 and ARCH §9.2 ("refuses all **uncached** LLM work"). Corrected gateway order:

**cache read → kill switch → single-flight → reserve → call → settle**

**Principle:** dedup never adds a provider call. A follower is always charged 0 and counts as 0 requests (`deduplicated`), the same rule as a cache hit (ARCH §9.2). Dedup never lets a request reach the provider without its own reservation.

**Recommendation P-11: key single-flight by `(userId, cacheKey)`.** The case it exists for is one user double-submitting (double-click, two tabs). Identical cold requests from *different* users within the same few seconds are rare at fewer than 20 users. Per-user keys remove every cross-user rule:

| Leader outcome | Follower (always the same user) |
| --- | --- |
| succeeded | gets the stored row; `deduplicated`, charged 0 |
| refused_quota / refused_budget | same refusal, logged with that status, charged 0 (same user and estimate → same decision) |
| disabled | can't happen: checked before single-flight |
| provider failure (timeout, 5xx, invalid, incomplete) | same `LlmFailedError` (502); `deduplicated` + `error_code`, charged 0; **no automatic re-run** (no retry storm during an outage) |
| settlement transaction failed | leader and followers get 502; the leader's row stays `reserved` at its estimate (conservative) |

Identical requests from different users then reserve and call independently. Each is charged to its own user, the partial unique index keeps one cache row, and both responses return that row. Accounting is correct with no special cases.

*Fallback if the documented cross-user dedup is kept:*
- a follower of a **different** user whose leader got `refused_quota` re-enters as a fresh request (at most twice, then proceeds without joining)
- a follower of the **same** user inherits the refusal
- `refused_budget` and failures are inherited as in the table

**Tests:**
- 20 parallel identical requests from one user → 1 provider call, 1 `succeeded` + 19 `deduplicated`
- the same from 3 users → ≤ 3 calls, 1 cache row, identical responses
- followers of a timed-out leader → 1 `failed` (estimate charged) + N `deduplicated` (charged 0)
- kill switch off → cache hits still served, misses `refused_disabled`

## R2-3. Translation (and analysis) invalidation

A bad `(lexeme, lang)` translation can come back from three places:
1. any `short_translation` cache entry whose batch contains the lexeme
2. the cached `lookup` output of **any form** of that lexeme in that language
3. fresh LLM output

Revision 1 deleted the row and invalidated only its source entry. That leaves 1 and 2 open.

**Mechanism: tombstone + revision. There is no hunting for cache entries.**
- `lexeme_translations` gets `revision int NOT NULL DEFAULT 0` and `invalidated_at timestamptz NULL`.
- Invalidating is one operator statement: `SET invalidated_at = now(), revision = revision + 1`.
- Reads treat an invalidated row as missing, so it joins the next `short_translation` batch with its revision.
- **Path 1 closed:** each lexeme's revision is part of the `short_translation` *cache input* (and is stripped from the model payload by `prompt.toModelInput()`), so old entries can never match.
- **Path 2 closed:** `lookup` projections write translations insert-if-absent. The tombstone row exists, so no cached lookup output can revive the translation.
- **Path 3 (fresh output) is the only refill:** `ON CONFLICT (lexeme_id, language) DO UPDATE … WHERE lexeme_translations.invalidated_at IS NOT NULL AND lexeme_translations.revision = excluded.revision`. Concurrent regenerations therefore replace the tombstone exactly once.
- The source `llm_cache` entry is not touched. A `lookup` entry also carries valid analyses, and invalidating it would add nothing.

**Analyses use the same mechanism.**
- `morph_lookups` gets `revision` + `invalidated_at`.
- The `lookup` cache input includes the morph revision, so every language variant of the old output is bypassed.
- Re-projection runs a conditional `UPDATE … WHERE invalidated_at IS NOT NULL AND revision = $r RETURNING`, then replaces the results in the same transaction.
- Old lexemes and word forms stay (they may be referenced, and are harmless otherwise).

**Details** have no projection. They keep `llm_cache.invalidated_at` and the partial unique index, as documented.

**Tests:**
- invalidate `pies`/ru → the next `psa` lookup makes exactly one `short_translation` call, which replaces the row
- a cold `psem` lookup whose cached `lookup`(ru) output holds the old text does **not** revive it
- two concurrent regenerations → one replacement
- an invalidated analysis is re-analyzed from any language without hitting old variants
- every `operations.sql` block is executed in the tests

## R2-4. Golden dataset: tiers instead of absolute lexeme identity

Lexeme identity choices (degree, participles, gerunds, suppletion, reflexive `się`, same-paradigm homonyms) differ between SGJP, NKJP, and traditional dictionaries. They are scored as accepted variants or as *product-convention adherence*, never as linguistic truth.

| Tier | Meaning | Scoring | Items |
| --- | --- | --- | --- |
| **A: uncontested** | lemma, POS, and key tags on which the references agree | gates model choice | psa, psy, rąk, oczu, braćmi, księża, tygodnia, mieście, kościele, koni, domu, Polacy, dzieci, przyjaciele, poszłam, szedł, idę, jem, wiem, będę, weź, wziąłem, mógłbym, śpię, czytając, przeczytawszy, zrobiono, baselines, drzwi/nożyczki/spodnie, Krakowie, dwóch, trzema, negatives (hund, xyzq, computer); for degree forms only degree/case/number are Tier A |
| **A-amb: genuine ambiguity** | every listed reading required | gates ambiguity coverage | mam (mieć, mama), mamy (mieć, mama), piec (noun, verb), bez (prep, noun), lecz (conj, leczyć), lata (lato, latać), była (być), stali (stal, stać) |
| **B: accepted lemma variants** | any member of the set counts | counted in lemma recall | lepszy / najlepszymi / większego / gorsza ∈ {positive lemma, own lemma}; lepiej ∈ {dobrze, lepiej}; ludzi ∈ {człowiek, ludzie}; zrobiony ∈ {zrobić, zrobiony}; pisanie ∈ {pisać, pisanie}; boję się ∈ {bać się, bać} |
| **C: product conventions** | our rules from ARCH §7.3 / §10.2 | reported as **prompt adherence**; drives prompt iteration, never gates model choice | zamek → one lexeme; participles → verb; degree → positive lemma; `się` kept in the lemma; multi-word → `phrase`; piesek ≠ pies; gender/aspect discriminator values; lemma + discriminator stable across two runs (R-09) |
| **D: optional readings** | neither required nor penalized | ignored | lata → rok; była → były; stali → stały; lodz → Łódź; laska suggestion |

- Analyses not listed anywhere go to a **manual-review list**, not counted as errors.
- Each item records the reference consulted (SGJP / Morfeusz 2 online lookup, consulted only, nothing imported). A native speaker signs off before the set gates anything (Q-6).
- **Model-choice gates:**
  - Tier A lemma recall ≥ 90% (Tier B equivalences count)
  - A-amb full coverage ≥ 80%
  - Tier A case/number accuracy ≥ 85%
  - schema-valid 100%
  - lookup p95 < 4 s
- **Prompt-adherence target** (Tier C): ≥ 80% before the prompts are frozen.

## R2-5. Controlled live evaluation before the gateway and dictionary

**Decides:**
- models (OD-03)
- whether Structured Outputs works with Zod 4 and the pinned SDK (R-N1)
- final prompt schemas + tagset, frozen as v1
- `maxOutputTokens` / timeouts
- tokens per call against the 50k/day cap (C-13) and cost against the budgets (R-N3)
- combined vs. split lookup (R2-1)

**Built for it and kept afterwards (no DB, no migrations, no app wiring):**
- grammar enums (`shared/contracts/dictionary.ts`, draft)
- `PromptDefinition`
- `LlmProvider` port + OpenAI adapter + error mapping (unit-tested with a stubbed client)
- cost function
- `normalize`, `deriveDiscriminator`, `refine()`
- draft prompts
- golden set + scorer (unit-tested)
- `tests/eval/run-eval.ts`

**Guardrails.** The run happens before `LlmGateway` exists, so it needs a **one-time, owner-approved exception to AGENTS security rule 3** (N-1):
- dev-only, never in `pnpm test` or CI, outside the server bundle
- requires `LLM_EVAL_LIVE=true` and a key **you** supply (I never write `.env`)
- provider-side cap configured first (OD-09)
- golden words only, no user data, `store: false`
- sequential calls, `maxRetries: 0`, timeouts
- **hard cost cap**: abort before any call whose estimate would push actual spend past the cap
- The harness gets the provider through the llm module's public factory (the one the container will use), so no lint exceptions are needed. Step 3.10 moves the harness onto the gateway and removes the exception.

**Matrix** (OD-03 prices; reasoning tokens may increase cost, the cap bounds it):

| Run | Calls | Est. cost |
| --- | --- | --- |
| lookup: ~60 LLM-bound items × 2 repetitions × 2 fast-tier candidates, ru | ~240 | ~$1.1 |
| split variant (analysis-only + `short_translation`), best model | ~120 | ~$0.5 |
| translations uk + en, 15-item subset, best model | ~30 | ~$0.15 |
| details: 10 lexemes × 2 detail-tier candidates, ru | 20 | ~$0.5 |
| **Total** | ~410 | **~$2.3, hard cap $3** (you set it) |

**Output:**
- `eval-results/` (git-ignored): per-model metrics by tier; schema-valid / refusal / incomplete rates; input / cached-input / output (incl. reasoning) tokens; p50/p95 latency; cost per call
- ru/uk/en translation CSV for manual review
- a findings note for DECISIONS
- reviewed outputs become fake-provider fixtures

**Gate:** you approve the findings, the model IDs, and the frozen v1 prompts before step 3.3.

## R2-6. What the MVP needs vs. what can be deferred

| Component | Verdict | Reason |
| --- | --- | --- |
| `llm_cache` (shared) | **Keep** | PRD US-03 cache rule; free re-projection (P-1) |
| `llm_usage` ledger, estimate-at-reservation → settlement | **Keep** | D-27, US-12/13; the only way to bound concurrent spend |
| Advisory-lock reservation | **Keep, simplified** (single lock, P-2) | budget correctness |
| Kill switch (after cache read, C-15) | **Keep** | US-12 |
| Zod re-validation + `refine()` before caching; timeouts; `max_output_tokens`; `maxRetries: 0` | **Keep** | security rule 6, R-02, cost bound |
| Clock port; fake provider | **Keep** | deterministic UTC windows; tests never call OpenAI |
| Projections (`lexemes`, `word_forms`, `morph_lookups` + results, `lexeme_translations`) | **Keep** | language split (R2-1); lexeme ids for details, reports, Phase 4 |
| Tombstone + revision invalidation | **Keep** (2 columns × 2 tables) | R2-3 correctness |
| `content_reports`; usage summary endpoint; `cache_hit` / refusal usage rows | **Keep** | US-04, US-12, US-13 |
| Single-flight | **Keep, simplified** (per user, P-11) | double-submit protection |
| 429 retry inside the reservation | **Defer** | rare at this scale. Meanwhile `rate_limited` / `network_before_send` → `failed`, charged 0 cost, counted as 1 request |
| Stale-reservation sweep | **Defer** → operator SQL | accounting-neutral (C-4) |
| Per-user limit overrides | **Defer** (P-7) | no story or UI |
| Details → `word_forms` projection | **Defer** (P-5) | no consumer |
| UnitOfWork port | **Defer** to Phase 4 | not needed with P-1 |
| `MORPHOLOGY_PROVIDER`, composite provider, dictionary import | **Defer** (D-09) | only `llm` exists |
| Structured JSON request logging (ARCH §15) | **Defer** | existing name-only error logs are enough |
| Redis, queues, workers, Fastify | **Not used** | nothing needs them |

## R2-7. Updated implementation sequence (each step green and reviewed before the next)
- [ ] **3.0 Prep:**
  - commit or discard the pending style change
  - your decisions (R2-8 + revision 1 §15)
  - install `openai` (exact pin)
  - OD-09 provider cap configured (by you)
  - candidate model IDs + eval cost cap
- [ ] **3.1 Eval kit** (R2-5 list, no DB): unit tests for adapter error mapping (stubbed client), scorer, `refine()`, `normalize`, discriminator, cost. The harness's first check is Structured Outputs + Zod 4.
- [ ] **3.2 Live eval** (you run it; I analyze the report). Results:
  - models (OD-03)
  - prompts frozen as v1 + version-hash test
  - final tagset
  - token and time limits
  - price table
  - token-cap and budget findings (any D-27 change is your call)
  - combined vs. split confirmed
  - fake fixtures

  **Gate: your approval.**
- [ ] **3.3 Shared:** Clock, canonical JSON, errors + mapper + `apiErrorSchema.resetsAt`.
- [ ] **3.4 Schema `0002`:** including the revision/tombstone columns; constraint and NFC/lower-case integration tests; `reset-database.ts`.
- [ ] **3.5 Gateway:**
  - ledger, single-lock reservation, settlement, per-user single-flight, cache repository
  - fake provider (eval fixtures), config, container
  - unit + integration tests (concurrency, quota/budget boundaries, UTC windows, kill-switch order, failure inheritance)
- [ ] **3.6 Dictionary:** read path + invariants I1–I5, tombstone regeneration, lookup / details / report use cases; tests for scenarios 1–8 and R2-3.
- [ ] **3.7 API:** contracts + 4 handlers; API E2E (401/400/404/403 + happy paths).
- [ ] **3.8 Frontend:** search, details, usage card, nav; E2E desktop + mobile + 360 px (Figma exports if provided).
- [ ] **3.9 Docs:** ARCHITECTURE (C-1…C-15), DECISIONS, README, `.env.example`, `operations.sql` (blocks executed in tests).
- [ ] **3.10 Eval through the gateway** (system job); remove the pre-gateway path and the rule-3 exception; optional regression run of the v1 prompts.

## R2-8. Approvals needed (new or changed in revision 2)

| # | Decision | Recommendation |
| --- | --- | --- |
| N-1 | One-time exception to AGENTS security rule 3 for the pre-gateway eval, under the R2-5 guardrails; removed in 3.10 | approve |
| N-2 | Eval cost cap ($3) and candidate model IDs per tier | you set them |
| N-3 | Tombstone + revision columns on `lexeme_translations` and `morph_lookups` (R2-3) | approve |
| N-4 | **P-11** single-flight keyed per user (amends ARCH §9.3 step 4) | approve; the fully specified cross-user fallback is in R2-2 |
| N-5 | Kill switch after the cache read (fixes C-15, aligns ARCH with the PRD) | approve |
| N-6 | Defer the 429 retry and the stale-reservation sweep (amends ARCH §9.3/§9.4) | approve |
| N-7 | Golden-set tiers; only Tier A / A-amb gate model choice | approve |

Revision 1 §15 items 1–13 still stand unchanged.

## R2-9. Owner conditions (2026-11-14) and status

Revision 2 was conditionally approved as the baseline. Only steps 3.0–3.1 are authorized. Conditions (DECISIONS D-36):
1. The $3 cap is an application-level estimate: pre-call estimation, post-call accounting, output-token limits, fail-closed on unknown usage or pricing. **Done in the harness (3.1); the same rules apply to the gateway (3.5).**
2. A search makes at most one charged call; a cold lookup never triggers a paid `short_translation` in the same request. **3.1: the lookup prompt's refine drops analyses without a translation. 3.6: when the lookup use case made a `lookup` call, any translations still missing (e.g. after the I2 adoption race) are returned as `null`, with no second call; tested.**
3. Concurrency test (3.6): an LLM result generated before a translation or morphology revision change must not overwrite newer state (conditional replace on `revision` + tombstone, R2-3).
4. Staged evaluation: smoke (3 calls) → pilot (12 words) → full only after explicit approval. **Prepared in 3.1.**
5. Live calls are off by default (`LLM_EVAL_LIVE=<stage>`); no paid call without explicit authorization.
6. `.env` untouched; pnpm policy preserved (openai 7.56.0, no `minimumReleaseAgeExclude`); lockfile diff limited to the `openai` entry.
7. Pending ESLint changes: already isolated by the owner in commit `8d8ef82`.

Status: 3.0 and 3.1 implemented and verified; waiting for review and the smoke-test authorization.

---

# Base plan (revision 1)

## 0. Context

Phases 1–2 delivered the skeleton, auth, identity/settings, CSRF middleware, and the app shell. Phase 3 delivers the product's core lookup experience (PRD US-03, US-04, US-05, US-12, US-13, and the reporting part of US-04): a user types a Polish word, form, or short expression, sees all plausible analyses with short translations in their translation language, opens AI-generated details, and reports bad results. All LLM work goes through one server-side gateway that caches results, deduplicates requests, enforces quotas and budgets, and keeps an accounting ledger (ARCHITECTURE §9) [A D-06, D-07, D-08, D-27].

**Out of scope for Phase 3:** saving to vocabulary (US-06), translation preview / re-translation (US-07; it reuses the `short_translation` feature later), review, stats, and the dictionary dataset import [A D-09]. Save buttons are **not rendered** on search results until Phase 4 (AGENTS "no nonfunctional controls").

**Prerequisite:** the working tree has uncommitted changes from this session's ESLint style change (semicolons + `vue/block-order`, 76 files). Commit or discard them **before** Phase 3 starts, so the Phase 3 diffs don't include style churn.

---

## 1. Inventory: what exists vs. what Phase 3 must build

| Area | Exists (P1/P2) | Phase 3 builds |
| --- | --- | --- |
| Composition root | `server/core/container.ts` (config, db, auth, identity) | wire `clock`, `llm`, `dictionary` |
| Config | `server/core/config.ts` (Zod, values never printed) | LLM vars (§4.6) |
| Errors | `server/core/shared/errors.ts`: `DomainError`, `ValidationError`, `NotFoundError`; mapper `server/utils/api-error-mapping.ts` | `QuotaExceededError` (429), `LlmUnavailableError` (503), `LlmFailedError` (502); optional `resetsAt` on `apiErrorSchema` |
| Handler helpers | `defineApiHandler`, `readJsonBody` (16 KiB), `requireUser`, `HttpFailure`, catch-all 404 | reuse as-is |
| CSRF | `server/middleware/origin-check.ts` + `server/core/auth/request-guard.ts` | nothing (new POSTs are covered automatically) |
| Clock port | **missing** (ARCHITECTURE principle 3 names it) | `server/core/shared/clock.ts` |
| Text normalization | **missing** | `server/core/shared/text.ts` (`normalize()`) |
| UnitOfWork port | missing | **not needed in Phase 3** (see P-1); deferred to Phase 4 (save + card) |
| DB schema | `auth.ts`, `identity.ts`; migrations `0000_auth`, `0001_identity` | `llm.ts`, `dictionary.ts`; migration `0002_dictionary_llm` |
| Modules | `identity` | `llm`, `dictionary` |
| `openai` SDK | **not installed** (it is on the ARCHITECTURE §1.2 approved list) | install, after explicit approval (AGENTS §6) |
| Lint boundaries | `eslint.config.mjs` already restricts `openai` to `llm/infrastructure` and drizzle/pg to `db` + `*/infrastructure` | nothing to add; prompts sit outside infrastructure and import only `zod` |
| Tests | unit/integration/build Vitest projects, Playwright desktop+mobile, `reset-database.ts`, test-DB guard, e2e session seeding | fake LLM provider, new integration suites, E2E specs, optional `eval` project |
| Frontend | dashboard placeholder, settings, login, `useUiStrings`, `fetchErrorDetails`, `useHydrated` | search page, details page, dictionary components, usage card in settings, nav link |

---

## 2. Contradictions and gaps found [C-n]

| # | Finding | Resolution |
| --- | --- | --- |
| C-1 | ARCH §9.3 step 8 writes dictionary projections inside the **llm** gateway's transaction. That conflicts with §4 ("a module only writes its own tables") unless there is a cross-module UnitOfWork. | P-1: projections go in a separate, idempotent dictionary transaction that rebuilds from the cache |
| C-2 | ARCH §6.2: lookup reads `morph_lookups` **before** the gateway, so hits served from projections never reach the gateway and no `cache_hit` row is logged. PRD US-13 requires every attempt to be logged, including cache hits, and needs a cache-hit-rate query. | The llm module exposes `recordCacheHit()`; dictionary calls it when it serves a lookup from projections |
| C-3 | ARCH §16 "Invalidate bad AI content": setting `llm_cache.invalidated_at` has **no effect on lookups**, because projections are read first. Deleting `morph_lookups` is listed as optional. | The operator procedure becomes mandatory and scripted: invalidate the cache row **and** delete the projection, in one transaction (§5.4) |
| C-4 | ARCH §9.3 step 5.2 sweeps stale `reserved` rows to `abandoned` inside the global lock. Per the §9.2.1 table, `reserved` and `abandoned` count identically (1 request, estimated cost), so the sweep never changes accounting. | P-3: move the sweep out of the hot path |
| C-5 | D-29 takes a per-user lock, **then** the global lock, in the same transaction. Every reservation therefore serializes on the global lock anyway, so the per-user lock adds a second lock and no throughput. | P-2: use one global advisory lock |
| C-6 | ARCH §9.6 puts prompts in `llm/prompts`, but the lookup schema needs Polish grammar enums owned by dictionary. Importing them would create an llm → dictionary cycle. | Grammar enums go in `shared/contracts/dictionary.ts` (the client renders them too); prompts import from there |
| C-7 | ARCH §5 says today's LLM usage gets added to `GET /api/me`. `/api/me` runs on every navigation (global middleware), and only settings and search need usage. | P-6: separate `GET /api/llm/usage`; Phase 2's `/api/me` stays unchanged |
| C-8 | ARCH §6.3 step 4 upserts details forms into `word_forms`. No Phase 3 or Phase 4 PRD flow saves a form from details. | P-5: defer; the cached output keeps the forms, so they can be projected later at no LLM cost |
| C-9 | D-34 / ARCH §7.2 add per-user LLM override columns "in the LLM phase". No UI or PRD story uses them; env defaults cover the operator's needs. | P-7: defer, which also removes the llm → identity dependency |
| C-10 | README marks `LLM_PROVIDER` as required. Making it required breaks every existing `.env`, and agents may not edit `.env` (AGENTS §6). | P-8: default `fake`, refused under `NODE_ENV=production` |
| C-11 | AGENTS: "handler → Zod parse → use case". `settings.patch.ts` passes the raw body and lets the use case validate. | Phase 3 handlers parse with the shared schema (documented rule). Use cases take typed input. Phase 2 is left alone |
| C-12 | ARCH §4 table: dictionary depends on `llm, shared`. Lookup and details need the user's **current** translation language, which identity owns. | The container injects `getTranslationLanguage(userId)` (from `identity.getSettings`); the module table gets updated |
| C-13 | D-27's 50,000 tokens/user/day vs. realistic prompt sizes. Every lookup re-sends the instructions (~1k tokens), so 30 lookups ≈ 50k tokens. **The token cap binds before the count caps** (§9, risk R-N2). | Measure in the eval; keep instructions compact; the owner may revisit (approval needed). Defaults are not changed |
| C-14 | ARCH section numbering: §8.10 comes before §8.9. | Fix in the docs update |

---

## 3. Implementation scope and file-level changes

### 3.1 New and changed files (representative; one file per responsibility)

**Shared core**
- `server/core/shared/clock.ts`: `interface Clock { now(): Date }`, `systemClock`.
- `server/core/shared/text.ts`: `normalize(input) → { display, key }`. NFC, trim, collapse whitespace, `key = display.toLowerCase()`. Length is counted in code points.
- `server/core/shared/canonical-json.ts`: stable key order, used for cache keys.
- `server/core/shared/errors.ts` (+): `QuotaExceededError { bucket, resetsAt }`, `LlmUnavailableError { reason: 'disabled' | 'budget' }`, `LlmFailedError`.
- `server/utils/api-error-mapping.ts` (+): 429 / 503 / 502 mappings. The body carries no provider detail.
- `shared/contracts/errors.ts` (+): optional `resetsAt` (ISO string). Additive only.

**LLM module** `server/core/modules/llm/`
- `domain/accounting.ts`: token estimate, cost in micro-USD (rounded up), the quota/budget decision as a pure function, UTC day/month windows, `resetsAt`.
- `domain/cache-key.ts`: `sha256(feature|promptVersion|model|targetLanguage|canonicalJSON(input))`.
- `domain/prompt.ts`: `PromptDefinition<I, O>` = `{ feature, version, modelTier, quotaBucket, instructions, schema, schemaName, maxOutputTokens, timeoutMs, refine(output, input) → O | Invalid }`.
- `application/ports.ts`: `LlmProvider`, `LlmCacheRepository`, `LlmLedger`.
- `application/gateway.ts`: `run(prompt, input, ctx) → { output, cacheEntryId, origin: 'cache' | 'fresh' | 'deduplicated' }` and `recordCacheHit(ctx, feature)`.
- `application/single-flight.ts`, `application/get-usage-summary.ts`.
- `prompts/lookup.v1.ts`, `prompts/short-translation.v1.ts`, `prompts/details.v1.ts`.
- `infrastructure/openai-provider.ts` (the only `openai` import), `infrastructure/model-prices.ts` (P-9), `infrastructure/fake-provider.ts` + `fake-fixtures.ts`, `infrastructure/drizzle-llm-cache-repository.ts`, `infrastructure/drizzle-llm-ledger.ts`, `infrastructure/lock-keys.ts`.
- `index.ts`: `createLlmModule({ db, config, clock })` exports `gateway`, prompts, `getUsageSummary`, and types.

**Dictionary module** `server/core/modules/dictionary/`
- `domain/tags.ts`: `buildTagKey(tags)` with a fixed category order (`verbForm, case, number, gender, person, tense, mood, degree`), skipping nulls.
- `domain/lexeme-identity.ts`: `deriveDiscriminator(pos, gender, aspect)`. Rejects a noun without gender or a verb without aspect.
- `domain/analysis.ts`: `MorphAnalysis`, validation, dedupe, `toRows()`.
- `domain/query.ts`: `classifyQuery(key)` returns `candidate`, or `not_polish` when there is no letter, or the text contains non-Latin letters (Cyrillic etc.), or disallowed characters. Answered locally: no LLM call, no quota use (P-10).
- `application/ports.ts`: `MorphologyProvider` (ARCH §10.1, plus an optional per-analysis `shortTranslation`), `DictionaryRepository`, `ReportRepository`.
- `application/lookup-word.ts`, `application/get-details.ts`, `application/report-problem.ts`.
- `infrastructure/llm-morphology-provider.ts`, `infrastructure/drizzle-dictionary-repository.ts`, `infrastructure/drizzle-report-repository.ts`.
- `index.ts`: `createDictionaryModule({ db, llm, getTranslationLanguage })`.

**Schema / migration**: `server/core/db/schema/llm.ts`, `server/core/db/schema/dictionary.ts`, `schema/index.ts` (+ exports), and `drizzle/0002_dictionary_llm.sql`, generated by `drizzle-kit generate`. Every constraint in §5 can be expressed in Drizzle (`check(sql…)`, `uniqueIndex().where()`, `foreignKey`). Hand-written SQL is used only if generation can't express something.

**Contracts**: `shared/contracts/dictionary.ts` (grammar enums, lookup / details / report schemas), `shared/contracts/llm-usage.ts`, and `shared/dictionary/forms-table.ts` (a pure pivot from a forms list to table rows, unit-tested under `shared/**`).

**Handlers** (thin: `requireUser` → shared Zod parse → one use case): `server/api/dictionary/lookup.post.ts`, `details.post.ts`, `reports.post.ts`, `server/api/llm/usage.get.ts`.

**Frontend**: `app/pages/search.vue`, `app/pages/dictionary/[lexemeId].vue`, `app/components/dictionary/{SearchForm,AnalysisCard,GrammarTags,AiLabel,ReportProblem,LlmLimitAlert,MeaningsList,FormsTable}.vue`, `app/composables/use-dictionary-api.ts`, `app/composables/use-llm-usage.ts`, `app/locales/en.ts` (+), `app/layouts/default.vue` (Search nav link), `app/pages/settings.vue` (usage card).

**Tests / tooling**: `tests/support/reset-database.ts` (+ new tables), `tests/support/fixed-clock.ts`, `tests/e2e/global-setup.ts` (truncate llm/dictionary tables in the `_test` DB), `playwright.config.ts` env (`LLM_PROVIDER=fake`), `vitest.config.ts` (+ `eval` project, excluded from `pnpm test`), `package.json` script `eval:morphology`.

**Docs**: ARCHITECTURE (implemented markers, C-fixes), DECISIONS (new D-entries + risks), README (move LLM vars to "Used now"), `.env.example` (LLM placeholders; `.env` itself is untouched), `docs/operations.sql` (invalidation, spend, cache-hit rate, sweep).

### 3.2 Dependencies
- **Add `openai`** (exact pin, latest major) after owner approval. It has no install script. The gateway owns retries, so the SDK runs with `maxRetries: 0`.
- No other additions. `ts-fsrs` waits for Phase 5.

---

## 4. Request flows

### 4.1 Lookup: `POST /api/dictionary/lookup { q }`
1. Handler: `requireUser`, then `lookupRequestSchema` (`q: string.max(300)`, `.strict()`).
2. `normalize(q)`. If it's empty or longer than **100 code points** after normalization, throw `ValidationError` (400) before any LLM work (US-03).
3. `classifyQuery(key)`. A clear non-candidate returns a `no_result` response with no LLM call and no usage row.
4. `lang = getTranslationLanguage(userId)`.
5. `repo.findLookup(key, provider.id, provider.version)`, where the version is the lookup prompt version.
   - **Hit:** `llm.recordCacheHit({ userId, feature: 'lookup' })`.
   - **Miss:** `morphology.analyze({ key }, { userId, lang })` runs the gateway with the `lookup` prompt. The gateway may answer from `llm_cache`, single-flight, or the provider. Then `repo.saveLookup(result, lang, cacheEntryId)` writes the idempotent projection transaction (§5.3).
6. For lexemes in the result with no `lexeme_translations[lang]`, make **one** batched `short_translation` gateway call, then `repo.saveTranslations`. If it fails with quota, unavailable, or failed, the response still returns the analyses, with `translation: null` and `translationsUnavailable: { code, resetsAt? }` (cached content keeps working, US-12).
7. Return every analysis, ranked.

Charging: a search costs **at most one** charged call. A projection miss means one `lookup` call (which includes translations in `lang`). A projection hit with missing translations means one `short_translation` call. Both use the `lookup` bucket [A ARCH §9.2].

The model receives the **lowercased key**, so the same cache key always means the same prompt input. Losing case only matters for things like Polak/polak, an accepted limitation (ARCH §7.3).

### 4.2 Morphology
- `LlmMorphologyProvider.analyze` maps the validated `lookup` output to `MorphAnalysis[]`. `discriminator` is derived **by code** (ARCH §7.3) and `isLemma` is derived as `form_key === lemma_key`, not asked of the model.
- Prompt `refine()` runs before caching, so invalid analyses never enter the cache. It **drops** any analysis whose:
  - noun has no gender, or verb has no aspect
  - `form` key ≠ input key (the model "corrected" the input)
  - lemma is empty or over 100 characters
  - translation is over 300 characters
  
  It also dedupes identical `(lexeme, tag_key)`. If `isPolish` is true and every analysis was dropped, the output counts as invalid: status `failed`, not cached.
- A `suggestion` must differ from the input, be normalized, and be at most 100 characters. It is shown as "did you mean …?", which runs a new lookup and never replaces the input (US-03).

### 4.3 Translation (`short_translation`) ⟶ R2: cache input carries lexeme revisions; results replace only tombstones (R2-1, R2-3)
- Input: `{ lexemes: [{ lemma, pos, discriminator }] }`, sorted canonically. Output: `{ items: [{ index, shortTranslation }] }`. `refine()` checks that the indices are complete and unique.
- The result is written to `lexeme_translations` with `ON CONFLICT DO NOTHING`, then read back. Whichever translation is stored first wins, so every user sees the same text.
- Phase 4's translation preview (US-07) reuses this feature unchanged.

### 4.4 Details: `POST /api/dictionary/details { lexemeId }`
1. Parse `{ lexemeId: uuid }`. `repo.findLexeme` throws `NotFoundError` (404) for an unknown id.
2. Gateway `details` prompt. Input `{ lemma, pos, discriminator }` uses natural keys, not the uuid, so cache entries survive lexeme merges. It runs with `lang` = the **current** language (US-05), in the `details` bucket.
3. Return meanings (translation, explanation, register, 2–5 examples `{ pl, translation }`), `forms: [{ form, tags }]` (a flat list using the same tag schema as lookup, pivoted into a table client-side by `shared/dictionary/forms-table.ts`), `aspectPartner`, `notes`, and `source: 'ai'`.
4. No `word_forms` writes in Phase 3 (P-5). Details never touch user data.

### 4.5 Reports: `POST /api/dictionary/reports { targetType, targetId, reason? }`
- `targetType ∈ lexeme | word_form | translation | details`. The `targetId` format depends on the type: a uuid; `"<lexemeId>:<lang>"` for translation; the `llm_cache` id for details. The target must exist, otherwise 404.
- Idempotent per user + target while open (partial unique index). The response is 201 for a new report and 200 for an existing one, both with `{ id }`.
- `reason` is optional, max 500. One click reports immediately; the optional text field sits in a small modal.

### 4.6 Configuration additions (`server/core/config.ts`)

| Var | Default | Notes |
| --- | --- | --- |
| `LLM_PROVIDER` | `fake` | `openai` requires the key and model vars. `fake` is **refused when `NODE_ENV=production`** (P-8); a build test covers this |
| `OPENAI_API_KEY` | — | required if `openai`; never printed |
| `OPENAI_MODEL_FAST`, `OPENAI_MODEL_DETAIL` | — | required if `openai`; startup fails if a model has no price entry (P-9) |
| `LLM_ENABLED` | `true` | kill switch |
| `LLM_DAILY_LOOKUPS_PER_USER` / `_DETAILS_` / `_TOKENS_` | 30 / 10 / 50000 | [A D-27], unchanged |
| `LLM_DAILY_BUDGET_USD` / `LLM_MONTHLY_BUDGET_USD` | 1.00 / 10.00 | [A D-27]; parsed into integer micro-USD |

`MORPHOLOGY_PROVIDER` is **not** added yet; only `llm` exists (YAGNI).

---

## 5. Database design: migration `0002_dictionary_llm`

Follows ARCH §7 conventions: `uuid DEFAULT uuidv7()`, `timestamptz`, text + CHECK, `ON CONFLICT DO NOTHING` + select. Only additive changes; Phase 1/2 tables are not touched.

### 5.1 LLM tables (owned by llm)
```
llm_cache
  id uuid PK, cache_key text NOT NULL, feature text CHECK in ('lookup','short_translation','details'),
  prompt_version text, model text, target_language text NULL CHECK in ('ru','en','uk'),
  input jsonb, output jsonb, is_negative bool default false,
  created_at timestamptz, invalidated_at timestamptz NULL
  UNIQUE INDEX (cache_key) WHERE invalidated_at IS NULL        -- [A ARCH 7.6]

llm_usage                                                        -- the only ledger [A ARCH 9.2.1]
  id uuid PK, user_id uuid NULL FK -> user ON DELETE SET NULL (explicit; ARCH §16),
  feature text CHECK, quota_bucket text CHECK in ('lookup','details'),
  model text, prompt_version text, cache_key text NULL,
  status text CHECK in ('reserved','succeeded','failed','cache_hit','deduplicated',
                        'refused_quota','refused_budget','refused_disabled','abandoned'),
  estimated_tokens int, estimated_cost_micro_usd bigint,        -- immutable worst case
  charged_tokens int, charged_cost_micro_usd bigint,             -- what counts (P-3)
  input_tokens int, cached_input_tokens int, output_tokens int,  -- provider-reported (0 if unknown)
  latency_ms int NULL, error_code text NULL,
  created_at timestamptz (written from Clock, not now()), finished_at timestamptz NULL
  INDEX (user_id, created_at), INDEX (created_at), INDEX (created_at) WHERE status = 'reserved'
  CHECK (charged_* >= 0), CHECK (status <> 'reserved' OR finished_at IS NULL)
```
Changes from the documented schema: `charged_tokens` and `charged_cost_micro_usd` replace the dual-column summing rules (P-3); `prompt_version` is added for reporting; the `ON DELETE` rule is made explicit. `created_at` comes from `Clock` so UTC-window tests are deterministic.

### 5.2 Dictionary tables (owned by dictionary): as ARCH §7.3, plus: ⟶ R2-3 adds `revision` + `invalidated_at` to `morph_lookups` and `lexeme_translations`
- `lexemes`: `UNIQUE (lemma_key, pos, discriminator)`. CHECK `lemma_key <> '' AND lemma_key IS NFC NORMALIZED AND lemma_key = lower(lemma_key)`. CHECK on the pos/discriminator matrix. `source`, `source_version`.
- `word_forms`: `UNIQUE (lexeme_id, form_key, tag_key)`, `UNIQUE (id, lexeme_id)` (target of the Phase 4 composite FK; created now), `INDEX (form_key)`, the same key CHECKs, `tags jsonb` (Zod-validated on write **and** read).
- `morph_lookups`: `UNIQUE (form_key, provider, provider_version)`. **+ `llm_cache_id uuid NULL FK -> llm_cache ON DELETE SET NULL`** records where the row came from, and lets invalidation use an exact join (C-3).
- `morph_lookup_results`: `PK (morph_lookup_id, rank)`, `UNIQUE (morph_lookup_id, word_form_id)`, `CHECK rank BETWEEN 0 AND 15`.
- `lexeme_translations`: `PK (lexeme_id, language)`, `CHECK length(short_translation) BETWEEN 1 AND 300`, **+ `llm_cache_id` (same as above)**.
- `content_reports`: as documented, plus `UNIQUE (user_id, target_type, target_id) WHERE status = 'open'`, `CHECK length(reason) <= 500`, `user_id ON DELETE CASCADE`, `INDEX (status, created_at)`.

### 5.3 Projection write (dictionary, one transaction, idempotent)
1. Upsert lexemes, then word forms, then translations, using `INSERT … ON CONFLICT DO NOTHING` followed by `SELECT` on the natural key. Rows are **sorted by natural key**, so concurrent projections with overlapping keys can't deadlock.
2. `INSERT morph_lookups … ON CONFLICT DO NOTHING RETURNING id`. If another writer won, read their row and skip the results. Otherwise insert the ranked results, with duplicate word forms removed.
3. If the transaction fails, nothing is lost: the next request misses the projection, gets an `llm_cache` hit (free), and projects again (P-1).

### 5.4 Cache invalidation ⟶ superseded by R2-3 (tombstone + revision); the details and prompt-bump bullets still apply
- **Bad lookup analysis:** set `llm_cache.invalidated_at` on the entry, and `DELETE FROM morph_lookups WHERE llm_cache_id = <entry>` (cascades to results). Lexemes and word forms stay: they may be referenced, and are harmless if unused.
- **Bad translation:** `DELETE FROM lexeme_translations WHERE lexeme_id = … AND language = …`, and invalidate its `llm_cache_id` entry.
- **Bad details:** invalidate the entry. The next request regenerates it, which the partial unique index allows.
- **Bulk (prompt fix):** bump the prompt version. Old cache keys and the lookup projection version (`provider_version`) are then bypassed automatically [A ARCH §9.6]. Bumping a version needs owner approval when it invalidates the cache broadly (AGENTS §6).
- Saved vocabulary (Phase 4) is never affected, because it stores snapshots [A PRD §4.1].

---

## 6. LLM provider, structured outputs, validation, prompts

### 6.1 Provider port
```ts
interface LlmProvider {
  readonly id: 'openai' | 'fake';
  complete<T>(req: { model; instructions; input: string /* delimited JSON */; schema: ZodType<T>; schemaName;
                     maxOutputTokens; timeoutMs }): Promise<
    | { kind: 'ok'; output: T; usage: Usage }
    | { kind: 'refusal'; usage: Usage }
    | { kind: 'error'; error: 'timeout' | 'rate_limited' | 'server' | 'insufficient_quota' | 'auth'
                     | 'invalid_output' | 'incomplete' | 'network_before_send'; usage: Usage | null }>;
}
```

### 6.2 OpenAI adapter [A ARCH §9.5]
- `client.responses.parse({ model, instructions, input, text: { format: zodTextFormat(schema, name) }, max_output_tokens, store: false })`, with `{ timeout, maxRetries: 0 }`. Reads `output_parsed`, refusals, `status === 'incomplete'` (for example `max_output_tokens` reached by reasoning), and `usage` (including `input_tokens_details.cached_tokens`).
- **Spike first (step 3.0):** confirm the pinned `openai` version's `zodTextFormat` accepts **Zod 4** schemas. If not, use `z.toJSONSchema()` → `text.format: { type: 'json_schema', strict: true }` with `responses.create`, then `JSON.parse` + Zod. The port stays the same either way.
- Model-facing schemas follow Structured Outputs rules: object root, every property required, `.nullable()` for absent values, no transforms or refinements (those go in `refine()`), bounded arrays (`max(8)` analyses, `max(80)` forms, `max(6)` meanings).
- The SDK error types are mapped once, in the adapter. Unit tests use a stubbed client object, never the network.

### 6.3 Gateway validation chain
Provider-side strict schema, then **Zod `safeParse` again**, then `prompt.refine()`. Anything that fails is `failed` / `invalid_output`, charged its actual usage, and **never cached** [A ARCH §9.4].

### 6.4 Prompts and versioning [A ARCH §9.6]
- Files `llm/prompts/<feature>.v1.ts`. **Any change to text, schema, or refine logic bumps the version.** A unit test snapshots a hash of `(instructions, JSON schema)` per version, so an unversioned edit fails CI.
- User input is sent as a delimited JSON value (`{"word":"psa"}`), never inserted into the instructions. The instructions say to treat it strictly as data (AGENTS security rule 7). No user identifiers are sent (ARCH §9.7).
- Key prompt rules:
  - list **all** plausible analyses, most likely first
  - same-paradigm homonyms (zamek) form one lexeme whose translation lists the main senses
  - aspect partners are separate lexemes
  - participles, gerunds, and impersonal forms map to the verb lemma
  - comparatives and superlatives map to the positive lemma
  - diminutives are their own lemma
  - reflexive verbs keep `się` in the lemma
  - multi-word expressions are `phrase`
  - no suggestion for a valid word
  - translations ≤ 300 characters in the target language
- Grammar enums (`shared/contracts/dictionary.ts`, NKJP-aligned readable names; the tagset gets finalized against the golden set in step 3.6):
  - `pos`: as ARCH §7.3
  - `gender`: `m1 m2 m3 f n`; `nonvir` for plural non-virile forms
  - `case`: `nom gen dat acc inst loc voc`
  - `number`: `sg pl`
  - `person`: `1 2 3`
  - `tense`: `present past future`
  - `mood`: `indicative imperative conditional`
  - `degree`: `pos com sup`
  - `verbForm`: `finite infinitive pact ppas pcon pant ger impersonal`
  - `aspect`: `impf pf biasp`
  - `confidence`: `high medium low`
  - `register`: `formal neutral colloquial vulgar`
- `maxOutputTokens` and timeouts start at lookup / short translation: 1,500 tokens, 10 s; details: 4,000 tokens, 30 s [A ARCH §9.3]. Tune them after the eval.

---

## 7. Concurrency, dedup, reservation, settlement, recovery

### 7.1 Gateway algorithm (`llm/application/gateway.ts`) ⟶ R2-2: kill switch moves after the cache read; single-flight keyed per user, failures inherited; R2-6: no 429 retry
1. `LLM_ENABLED=false`: insert `refused_disabled` and throw `LlmUnavailableError('disabled')`.
2. Compute the key, then read the active `llm_cache` row. On a hit, insert `cache_hit` (charged 0) and return.
3. **Single-flight** (in-process `Map<key, Promise>`, registered synchronously before the first `await`, removed in `finally`) [A ARCH §9.3]. A follower awaits the leader and inserts `deduplicated` (charged 0). If the leader was refused for **its own user's** quota, the follower runs once as its own leader. Every other leader outcome is shared unchanged.
4. **Reserve:** one short `READ COMMITTED` transaction:
   - `pg_advisory_xact_lock(LLM_LEDGER_LOCK)` (P-2: single lock)
   - **one aggregate query** with `FILTER` clauses returns: the user's bucket count today, the user's charged tokens today, global charged cost today, and global charged cost this month (the scan is bounded by `created_at >= month start`)
   - the pure `decide()` function
   - insert one row: `reserved` (charged = estimate), or `refused_quota` / `refused_budget` (charged 0)
   - commit

   Checks, in order:
   - bucket count < limit
   - user tokens + estimate ≤ limit
   - global day cost + estimate ≤ daily budget
   - global month cost + estimate ≤ monthly budget

   `system` jobs (`user_id NULL`, used only by the eval) skip the per-user checks.
5. **Provider call:** `maxRetries: 0`. Retry **once**, with jitter, only on `rate_limited` (not `insufficient_quota`) or `network_before_send`, inside the same reservation [A ARCH §9.4]. No abort on client disconnect: the cost is already incurred.
6. **Settle success:** one transaction runs `INSERT llm_cache ON CONFLICT DO NOTHING`, selects the active row, and updates usage to `succeeded` with actual tokens and charged = actual cost. The gateway returns the **stored** row [A ARCH §9.3 step 9].
7. **Settle failure** (a single `UPDATE … WHERE id = $id AND status IN ('reserved','abandoned')`):

   | Failure | Charged |
   | --- | --- |
   | timeout | estimate |
   | 5xx | reported usage, otherwise estimate |
   | invalid output, incomplete | actual |
   | `insufficient_quota`, auth | 0, and logged at error level as an operator alert |

   Status is `failed`. A refusal or a valid negative result is `succeeded` and cached with `is_negative`.
8. **Recovery:** if a settlement transaction fails or the process crashes, the row stays `reserved` and keeps counting at its estimate, which is conservative and correct. A `reserved` row can't block anything beyond its own estimate.

### 7.2 Why this stays correct
- Every check-then-insert happens under one database-wide lock, so no interleaving can exceed a limit (no lock-ordering argument needed). Multiple processes stay correct [A A-02 note].
- `READ COMMITTED` means each statement after the lock sees all previously committed reservations. A test asserts the transaction isolation level.
- Counting is just `SUM(charged_*)` over all rows, plus `COUNT(*) FILTER (status IN reserved, succeeded, failed, abandoned)` for request counts. There are no per-status `CASE` rules spread across queries.
- Overshoot is possible only when actual cost exceeds the estimate (stale prices, reasoning tokens, or the reasons in ARCH §9.2). It is always recorded truthfully [A ARCH §9.2]. Provider-side caps remain the hard limit [A OD-09].

### 7.3 Simplifications proposed (owner approval)
- **P-1 Separate projection transaction** instead of cross-module writes inside the gateway transaction. Gains: no UnitOfWork, module boundaries kept, failure rebuilds itself from the cache. Cost: none, because projections are pure functions of the cached output.
- **P-2 One global advisory lock** (supersedes D-29's two locks). Gains: one lock and one query; deadlock-freedom needs no argument; the "user lock doesn't block others" test disappears. Cost: other users' reservations wait a few milliseconds. At <20 users that can't be measured, and the global lock already serializes everyone under D-29 (C-5).
- **P-3 Charged columns + no hot-path sweep.** `charged_tokens` / `charged_cost_micro_usd` start at the estimate when reserved and are overwritten at settlement. `abandoned` stays as a status, set by an operator SQL block (and optionally once at startup), because it never changes accounting (C-4).
- Kept as documented, because they are cheap and protect real cases: single-flight (double-click, two tabs), the one retry on 429, and storing the raw output in `llm_cache` (re-projection without paying again).

---

## 8. API contracts and frontend

### 8.1 Contracts (`shared/contracts/dictionary.ts`, `llm-usage.ts`)
```
POST /api/dictionary/lookup   req { q: string(max 300) }.strict()
  200 { query: { input, normalized }, status: 'ok' | 'no_result', isPolish, suggestion: string|null,
        translationLanguage, source: 'ai',
        analyses: [{ rank, wordFormId, form, tags, isLemma, confidence,
                     lexeme: { id, lemma, pos, discriminator },
                     translation: { text, language } | null }],
        translationsUnavailable: { code: 'quota_exceeded'|'llm_unavailable'|'llm_failed', resetsAt?: string } | null }
POST /api/dictionary/details  req { lexemeId: uuid }.strict()
  200 { lexeme, language, source: 'ai', meanings: [{ translation, explanation|null, register|null,
        examples: [{ pl, translation }] }], forms: [{ form, tags }], aspectPartner: string|null, notes: string|null }
POST /api/dictionary/reports  req { targetType, targetId(max 80), reason?(max 500) }.strict()  → 201|200 { id }
GET  /api/llm/usage           200 { day, resetsAt, available: boolean,
        lookups: { used, limit }, details: { used, limit }, tokens: { used, limit } }
Errors: 400 validation_failed · 401 unauthenticated · 403 forbidden (origin) · 404 not_found
        429 quota_exceeded { resetsAt } · 503 llm_unavailable · 502 llm_failed · 500 internal_error
```
Every handler sets `Cache-Control: private, no-store`. Responses carry only validated, text-rendered content.

### 8.2 Frontend (Figma Make = visual spec [A D-30]; PRD wins [A D-22])
- **The prototype is still not machine-readable (R-18).** Owner action: export the frames for the search box, results (single and multiple analyses), suggestion and no-result states, details, quota message, and report. Without them, screens use the Phase 2 Nuxt UI system and get aligned later.
- `/search?q=…`: the query lives in the URL, so back navigation and the details round-trip work. The POST runs **client-side only**: SSR never POSTs, because an SSR request has no `Origin` and the CSRF middleware would reject it. A repeat visit is a cache hit and free.
  - States: idle, loading skeleton, results, `no_result`, suggestion link, `translationsUnavailable` notice, quota alert, unavailable alert, generic error.
  - The submit button stays disabled until hydration and while a request is pending [A D-35].
- `AnalysisCard`: lemma and form (`lang="pl"`), POS, readable grammar tags (labels from `en.ts`), translation, confidence, an "AI-generated" label, a "Details" link, and a "Report a problem" action. **No Save, no audio** [A D-20]; each deviation from Figma goes in the change description.
- `/dictionary/[lexemeId]`: numbered meanings with register and examples (Polish text has `lang="pl"`), a forms table pivoted by `forms-table.ts` (nouns: case × number; adjectives: case × gender group × number; verbs: key forms), and the aspect partner.
- Quota message: "Daily lookup limit reached. Resets at {local time}". The time is converted with `Intl.DateTimeFormat` using `effectiveTimezone`. Budget or kill switch: "AI features are temporarily unavailable." Cached content and the rest of the app keep working.
- Settings: a "Today's AI usage" card (lookups x/30, details y/10, reset time). The dashboard is unchanged apart from the existing nav [A D-18].
- All strings go in `app/locales/en.ts`. No `v-html`. The result list is an `aria-live="polite"` region. Mobile-first at 360 px.

---

## 9. Golden dataset for morphological accuracy (`tests/eval/golden/morphology.ts`) ⟶ R2-4: item list kept; scoring by tiers; metrics/gates replaced

Format per item: `{ id, input, category, expect: { isPolish, suggestion?: string|null, required: [{ lemma, pos, discriminator?, tags? }], optional: [...], forbiddenLemmas?: [], singleLexeme?: boolean }, note }`.
**A native speaker should review it before it gates a model choice** (open question Q-6).

| Category | Items (expected) |
| --- | --- |
| Baseline lemmas | pies (noun m2), kot, dom (m3), kobieta (f), okno (n), dobry (adj), robić (verb impf), zrobić (pf), szybko (adv), i (conj) |
| Noun stem alternation / irregular plural | psa → pies gen+acc sg · psy → pies nom/acc/voc pl · ludzi → człowiek gen/acc pl (alt: ludzie) · dzieci → dziecko · oczu → oko gen pl · rąk → ręka gen pl · braćmi → brat inst pl · księża → ksiądz nom pl · przyjaciele → przyjaciel · tygodnia → tydzień gen sg · mieście → miasto loc sg · kościele → kościół loc/voc sg · koni → koń gen pl · domu → dom gen/loc/voc sg · Polacy → Polak nom pl m1 |
| Adjective degree (suppletive) | najlepszymi → dobry sup inst pl · lepszy → dobry com · większego → duży com gen sg · gorsza → zły com f · lepiej → dobrze com (adv) |
| Verbs, irregular | poszłam → pójść past 1sg f · szedł → iść · idę → iść pres 1sg · jem → jeść · wiem → wiedzieć · będę → być fut 1sg · weź → wziąć imper · wziąłem → wziąć past · mógłbym → móc cond 1sg m · śpię → spać |
| Participles / gerund / impersonal | zrobiony → zrobić ppas · czytając → czytać pcon · przeczytawszy → przeczytać pant · pisanie → pisać ger (alt: noun pisanie) · zrobiono → zrobić impersonal |
| Ambiguous (all required) | mam → mieć pres 1sg + mama gen pl · mamy → mieć 1pl + mama · lata → lato gen sg + latać 3sg (optional: rok pl) · była → być past 3sg f + były adj · piec → noun m3 + verb impf · bez → prep + noun m3 · lecz → conj + leczyć imper · stali → stal gen/dat/loc sg + stać past 3pl m1 (optional: stały) |
| Same-paradigm homonym | zamek → **exactly one lexeme** (noun m3); details must give ≥ 2 distinct meanings |
| Plural-only | drzwi, nożyczki, spodnie (noun pt) |
| Proper nouns | Krakowie → Kraków loc sg (m3) |
| Reflexive / multi-word | boję się → bać się pres 1sg · bać się (verb impf) · dzień dobry (phrase) · na razie (phrase) |
| Numerals | dwóch → dwa gen/loc (acc m1) · trzema → trzy inst |
| Diminutive | piesek → piesek (m2), forbidden lemma: pies |
| Missing diacritics | zolw → suggestion żółw · zrodlo → źródło · lodz → łódź (Łódź acceptable) · sie → się · laska → valid word, analyses required, suggestion optional (must not force a correction) |
| Not Polish | hund, computer, xyzq → isPolish false · собака, 123 → rejected locally (no LLM call) |

**Metrics (live eval):**
- lemma recall: share of required analyses whose lemma appears
- full-ambiguity coverage: share of ambiguous items with every required analysis present
- top-1 lemma accuracy
- POS and discriminator accuracy
- case/number tag accuracy on matched analyses
- forbidden-lemma rate
- suggestion precision
- negative accuracy
- schema-valid rate
- p50/p95 latency
- tokens and cost per item

Translations get a CSV for manual review (ru/uk/en), not an automatic score.

---

## 10. Tests

**Unit (Vitest, in-memory fakes, fixed Clock):**
- `normalize`: NFC/NFD Polish letters, whitespace, code-point length
- `classifyQuery`
- `buildTagKey` ordering
- discriminator derivation and rejection
- analysis validation, dedupe, `toRows`
- canonical JSON and cache key
- cost rounding up; estimate ≥ actual for fixtures
- `decide()`: every limit, `≤` vs `<` boundaries
- UTC day/month windows: 23:59:59.999 vs 00:00, month rollover, `resetsAt`
- single-flight: one leader, follower re-runs on the leader's quota refusal
- gateway status transitions per §7.1, using fake repositories (including a failing settlement that leaves `reserved`)
- OpenAI adapter error mapping (stubbed client)
- prompt `refine()` cases
- prompt version hash snapshots
- error mapper 429/503/502
- contract schemas (extra keys, lengths, uuid)
- `forms-table` pivot

**Integration (Docker Postgres `_test`, fake provider):**
- Schema:
  - every CHECK and unique index
  - pos/discriminator matrix
  - NFC and lower-case agreement between `normalize()` and PostgreSQL for `ĄĆĘŁŃÓŚŹŻ` [A ARCH §7.3]
  - `llm_cache` partial unique allows regeneration after invalidation
- Gateway:
  - 20 parallel identical requests → 1 provider call, 1 cache row, 1 `succeeded` + 19 `deduplicated`
  - two gateway instances (separate single-flight maps) → 2 provider calls, **1 cache row**, both return the same row
  - user at the quota boundary: limit L, 3L parallel distinct requests → exactly L reserved/succeeded
  - token boundary
  - global daily and monthly budget across 5 users never exceeded
  - counting rules per status
  - UTC boundary with a fixed Clock
  - timeout → `failed`, estimate charged, not cached
  - invalid output → `failed`, actual charged, not cached
  - `insufficient_quota` → charged 0
  - negative result cached with `is_negative`
  - transaction isolation is `READ COMMITTED`
- Dictionary:
  - lookup projections written; a second lookup makes no provider call and logs `cache_hit`
  - switching language triggers only `short_translation`
  - deleting `morph_lookups` → re-projected from cache with zero provider calls
  - concurrent projections of overlapping lexemes (no deadlock, no duplicates)
  - translations first-writer-wins
  - details cached per lexeme and language; unknown id → `NotFoundError`
  - reports idempotent, target validated
  - usage summary matches the ledger
- Network guard: a `fetch` spy fails the test on any outgoing request, and the OpenAI provider is never constructed when `LLM_PROVIDER=fake`.

**Build:** `tests/build/production-build.test.ts` (+): startup fails with `LLM_PROVIDER=fake` under `NODE_ENV=production`.

**E2E (Playwright, desktop + mobile, plus a 360 px overflow check; fake provider; production-equivalent limits):**
- search `pies` → translation + AI label
- `psa` → lemma pies + tags
- `mam` → 2 analyses
- `zolw` → suggestion link; input unchanged until clicked
- `xyzq` / Cyrillic → no-result state
- details page → meanings, examples, forms table
- report → confirmation
- quota: burn 30 uncached lookups through the fake provider's synthetic `e2etest-<n>` words → quota alert with local reset time
- settings shows usage
- no Save or audio controls rendered

**API spec** (each endpoint): 401, 400 (too long, extra keys, bad uuid), 404 (unknown lexeme, unknown report target), 403 origin. The shared dictionary has no "other user's resource". Reports have no read endpoint, so cross-user access can't happen; the test documents this.

**Optional live eval** ⟶ R2-5: moved before implementation (steps 3.1–3.2), then re-pointed at the gateway (3.10). (`pnpm eval:morphology`, Vitest project `eval`, **never in `pnpm test` or CI**):
- Requires `LLM_EVAL_LIVE=true`, `LLM_PROVIDER=openai`, the key, and the `_test` DB, which is truncated first so the cache is cold.
- Runs **through the real gateway** as a system job (AGENTS rule 3), so usage and budgets apply.
- Writes `eval-report.json` + `translations.csv` (git-ignored).
- Prerequisite: provider-side cap configured [A OD-09]. Expected cost < $0.05 per run on the fast tier.

---

## 11. Acceptance criteria (measurable)
1. `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e` all pass. No test calls the network or needs an OpenAI key.
2. `openai` is imported only under `llm/infrastructure` (lint). No LLM call bypasses the gateway: provider construction happens only in `createLlmModule`.
3. Concurrency: the gateway integration criteria in §10 pass 20/20 consecutive runs (loop locally once before merge).
4. Accounting: for every status, the summed `charged_*` matches the ARCH §9.2.1 table. No limit is exceeded in any boundary test.
5. Lookup: input over 100 code points → 400 with zero `llm_usage` rows. A cached lookup makes zero provider calls and adds one `cache_hit` row. A language switch makes exactly one `short_translation` call.
6. Latency (local Docker, informative, not a CI gate): cached lookup p95 < 300 ms server time over 100 requests [A PRD §6].
7. Invalidation SQL blocks in `operations.sql` verified by an integration test, which runs them against the `_test` DB and confirms the next lookup regenerates.
8. UI: all E2E flows pass on desktop and mobile; no horizontal scroll at 360 px; every Polish string has `lang="pl"`; every generated result shows the AI label.
9. Docs updated in the same change (ARCHITECTURE, DECISIONS, README, `.env.example`, `operations.sql`).
10. ⟶ R2-4 gates replace this item. Before a production model is chosen (OD-03), the live eval reaches:
    - lemma recall ≥ 90%
    - full-ambiguity coverage ≥ 80%
    - schema-valid 100%
    - case/number accuracy ≥ 85%
    - lookup p95 < 4 s

---

## 12. Phased implementation checklist ⟶ replaced by R2-7
- [ ] **3.0 Prep:** commit or discard the pending style change; owner decisions §15; install `openai` (pinned); throwaway spike on `zodTextFormat` + Zod 4 (not committed).
- [ ] **3.1 Shared:** Clock, `normalize`, canonical JSON, new errors + mapper + `apiErrorSchema.resetsAt`; unit tests.
- [ ] **3.2 Schema:** `llm.ts`, `dictionary.ts`, `drizzle-kit generate` → review `0002` SQL; update `reset-database.ts`; schema integration tests.
- [ ] **3.3 LLM core:** accounting, cache key, prompt type, gateway, single-flight, ports; unit tests with fakes.
- [ ] **3.4 LLM infra:** Drizzle ledger + cache repo, fake provider + fixtures, config vars, container wiring; gateway integration tests (concurrency, quota, budget, UTC).
- [ ] **3.5 OpenAI adapter** + model price table; adapter unit tests (stubbed client).
- [ ] **3.6 Prompts v1** (lookup, short_translation, details) + `refine()` + version hash test; golden dataset file.
- [ ] **3.7 Dictionary module:** domain, use cases, repositories, `LlmMorphologyProvider`; unit + integration tests.
- [ ] **3.8 API:** contracts + 4 handlers; API E2E spec.
- [ ] **3.9 Frontend:** search, details, components, usage card, nav; E2E desktop + mobile (aligned to the Figma exports if provided).
- [ ] **3.10 Docs:** ARCHITECTURE, DECISIONS (new D-entries, risks), README, `.env.example`, `operations.sql`; mark Phase 3 done in AGENTS §1.
- [ ] **3.11 (optional, owner-run)** eval harness → live run with the owner's key after OD-09 → model choice recorded (OD-03).

---

## 13. Major technical risks
| ID | Risk | Mitigation |
| --- | --- | --- |
| R-01 | LLM morphology errors (wrong lemma or tags, invented forms) | golden-set eval before choosing a model; `refine()`; confidence + AI label; reports; version bumps |
| R-N1 | `openai` SDK helper incompatible with Zod 4 | spike in 3.0; `z.toJSONSchema` fallback behind the same port |
| R-N2 | **The 50k tokens/user/day cap binds before the 30-lookup cap** (instructions are re-sent every call) (C-13) | compact instructions; the eval measures tokens per call; report the numbers to the owner (changing the default needs approval) |
| R-N3 | **The monthly $10 budget binds with details on a mid-tier model** (~$0.01–0.015 per uncached details call → ~700–1,000 per month across all users) | cache sharing; details on the fast tier if the eval allows; show the "temporarily unavailable" state clearly |
| R-N4 | Reasoning tokens exhaust `max_output_tokens` → incomplete, billed, uncached | headroom in `maxOutputTokens`; count incomplete responses as `failed` with actual cost; tune after the eval |
| R-02 | Cache poisoning (shared cache) | validation before caching; scripted invalidation (§5.4); reports |
| R-09 | Duplicate lexemes from inconsistent gender/aspect | code-derived discriminator; operator merge procedure [A ARCH §16] |
| R-N5 | Deadlocks between concurrent projections | sorted natural-key upserts; integration test |
| R-08 | `lower()` / NFC in JS and the DB collation disagree | integration test over Polish letters |
| R-N6 | E2E cache and ledger state leaking between runs in the shared `_test` DB | E2E global setup truncates llm/dictionary tables (guarded by the `_test` name) |
| R-18 | Figma not machine-readable | owner exports frames; otherwise align later |

## 14. Open questions
- **Q-1** Confirm that saving to vocabulary is out of Phase 3 (no Save buttons until Phase 4).
- **Q-2** Can you export the Figma frames (search, results, suggestion/no-result, details, quota, report)?
- **Q-3** Model IDs for the fast and detail tiers, and where to keep the price table (code constant vs. env) (OD-03, P-9).
- **Q-4** Should the report action collect an optional reason (proposed), or be a pure one-click flag?
- **Q-5** Should startup also mark stale `reserved` rows `abandoned` (cosmetic), or only the operator SQL?
- **Q-6** Who reviews the golden dataset linguistically (a native speaker)?
- **Q-7** Do the models you're considering support/need a reasoning-effort parameter? If yes, add it per prompt tier.

## 15. Decisions required before coding (owner approval) ⟶ plus R2-8
| # | Decision | Recommendation |
| --- | --- | --- |
| 1 | Install `openai` (exact pin; on the ARCH §1.2 list, but AGENTS §6 needs explicit approval) | approve |
| 2 | **P-1** projections in a separate idempotent transaction (deviation from ARCH §9.3 step 8) | approve |
| 3 | **P-2** a single global advisory lock (supersedes **D-29**) | approve. D-29 also works if you prefer to keep it; the cost is one extra lock and one extra test |
| 4 | **P-3** charged columns initialized at reservation; no hot-path sweep | approve |
| 5 | **P-4** grammar enums in `shared/contracts`, prompts stay in `llm/prompts` | approve |
| 6 | **P-5** defer details → `word_forms` projection | approve |
| 7 | **P-6** `GET /api/llm/usage` instead of extending `/api/me` (amends ARCH §5) | approve |
| 8 | **P-7** defer per-user LLM override columns (amends D-34) | approve |
| 9 | **P-8** `LLM_PROVIDER` defaults to `fake`; `fake` refused in production (security-relevant config) | approve |
| 10 | **P-9** price table location + model IDs (OD-03); provider-side cap configured before any live call (OD-09) | code constant keyed by model ID; startup fails on an unknown model |
| 11 | **P-10** local pre-filter: input with no letters or non-Latin letters → `no_result` without an LLM call | approve |
| 12 | Dictionary depends on identity for the translation language, through an injected function (module table update, C-12) | approve |
| 13 | Prompt version bumps after the eval invalidate the cache for that feature (AGENTS §6) | approve as part of Phase 3 tuning, before any real user traffic |

---

## Verification (end-to-end, after implementation)
1. `docker compose up -d db`; `pnpm lint && pnpm typecheck && pnpm test && pnpm test:e2e`.
2. `pnpm dev` with the default `LLM_PROVIDER=fake`:
   - sign in, search `psa`, `mam`, `zolw`, `xyzq`; open details; report
   - check `llm_usage` / `llm_cache` rows with `docs/operations.sql` (cache-hit rate, spend)
3. Run the invalidation SQL block for `psa`; the next search regenerates it (one new provider call in fake-provider logs).
4. Optional, owner: `pnpm eval:morphology` with a real key after OD-09; review `eval-report.json` against §11 item 10.
