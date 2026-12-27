# Phase 4 — Saved vocabulary and FSRS review: implementation plan

Status: **revision 2, approved by the owner on 2026-12-20**, including every carried-forward decision and the four new decisions in section 4. No revision 3 is required. Recorded in `docs/DECISIONS.md` as D-51–D-62.
Implementation runs step by step (4.0–4.10). Each step starts only when the owner names it and stops for review. Step 4.0 was authorized on 2026-12-20.
Legend: **[AC-n]** = implementation clarification given with the approval (2026-12-20), recorded in the acceptance criteria of the step it governs. Paths are relative to the repository root.

## 1. Context

Phase 3 gave Słówko search, details, and the LLM gateway, but a learner cannot keep or review a word yet. Phase 4 closes that loop: save a lemma, a form, or both; manage saved items; review them daily with FSRS; see basic counts on the dashboard.

**Approval history.** Revision 1 was accepted in principle. Revision 2 answers the owner's points A–I and was approved as written, together with clarifications AC-1 to AC-6. Approving the plan approves its decisions; it does not start any step.

**How revision 2 was prepared.** Read-only. Nothing in the repository, dependencies, migrations, settings, or branches changed. `.env` was not read and no LLM calls were made. Step 4.0 re-established the validation baseline.

---

## 2. Changes from revision 1

| Point | Revision 1 | Revision 2 |
| --- | --- | --- |
| A. Time zone | PostgreSQL computed the day; unknown zones silently became `Europe/Warsaw` | Node computes the day and PostgreSQL never receives a zone name. New values must be named IANA zones. No silent substitution |
| B. Deleted items | Mentioned in passing | Documented MVP limitation, no extra table |
| C. Idempotency | Id, card, and rating compared | Id, card, rating, **and expected version** compared. Replay after later reviews and after deletion is defined |
| D. Eligibility | Version, suspension, and limit checked | Cards that are not due are also refused, inside the transaction |
| E. Provenance | Server compares with the dictionary | Same, with exact meaning and limitations written down. The confirmed text is always stored as sent |
| F. Conversion | Outline only | Full request and response contracts. The proposal is identified by its existing dictionary revision |
| G. FSRS fields | Two fields assumed derivable | Must be proven by round-trip tests in 4.1, or the schema changes before 4.2 |
| H. Boundaries | Port and read exception | Adds transaction ownership, one lock order, and a lock-free content reader |
| I. Test safety | Fake provider and database guards | Every guard listed. Reset paths audited. E2E verified in 4.2 |

### Two places where the request and the code differed

1. **The E2E suite had no ledger assertion.** Assertions that ledger rows use `fake:` models existed only in the offline evaluation and integration tests. E2E proved isolation through the environment guards and the `[fake]` text. **Fix:** step 4.2 adds a Playwright global teardown that fails if any `llm_usage` row names a model without the `fake:` prefix (D-61, AC-1).
2. **R-12 said local days are computed in SQL.** Doing that is what creates the Node and PostgreSQL mismatch. **Fix:** compute the day start in Node and update R-12 (D-59; R-12 updated in step 4.0).

---

## 3. Repository audit (condensed, 2026-12-20, before step 4.0)

- `main` at `e30bb39`, clean, in sync with `origin/main`, all of Phase 3 merged. Next migration is `0003`. `ts-fsrs` is not installed. Both local Claude Code permission files are ignored.
- **Roadmap conflict.** AGENTS.md listed Phase 4 as vocabulary only, and `.claude/plans/phase-3.md` puts `ts-fsrs` in Phase 5. US-06 and ARCHITECTURE section 4 need a card at save time. *(Resolved by D-51.)*
- **Stale text.** Step 3.10 "awaiting review" in AGENTS.md and README; the DECISIONS date; the phase-3.md header; R-27 on `.claude/settings.json`. *(Fixed in step 4.0.)*
- **Wrong references.** `auth-schema.ts` in ARCHITECTURE; a missing test cited in `server/core/db/schema/auth.ts`; `homonym_no` and `gloss_hint` in R-09; "cache key" in the `content_reports.targetId` comment. *(Fixed in step 4.0.)*
- **Accidental files.** `phase3-review.patch` and `phase3-review_2.patch` in the repository root. *(Removed in step 4.0.)*
- **Missing mapping.** `server/utils/api-error-mapping.ts` has no `409`. *(Step 4.1.)*
- **Design gaps** in ARCHITECTURE 6.4–7.5: duplicate cards for `psa` (two `word_forms` rows), double review of one card state, no ownership constraints, no lemma or tag snapshots, and a timestamp used as a version. *(Superseded by D-54–D-58; the sections are rewritten as the steps implement them.)*

---

## 4. Decisions

### Accepted in principle, carried into step 4.0

| Decision | Recorded as |
| --- | --- |
| Combined scope, with the rest of US-10 in Phase 5 (still MVP); patch files removed; Figma as the visual specification | D-51 |
| `ts-fsrs` pinned to `6.0.1`; explicit FSRS-6 with default weights, steps 1m and 10m, relearning 10m, fuzz off | D-52 |
| Recognition only | D-53 |
| One saved form per user, lexeme, and normalized spelling; snapshots; integer versions; atomic item and card lifecycle; manual entry of missing translations; no silent unarchiving or replacement | D-54 |
| Per-user review lock; limit enforced on answer | D-55 |
| Composite ownership keys | D-58 |

### New in revision 2, approved with this plan

| # | Decision | Why | Recorded as |
| --- | --- | --- | --- |
| 1 | Compute the local day start in Node with `Temporal`, and update R-12 | One time zone database instead of two. Confirmed available in the installed Node 26 and TypeScript; runtime compatibility is verified in 4.1 (AC-4) | D-59 |
| 2 | Narrow the settings contract: `timezone` must be a **named** zone, so `+02:00` is rejected | Offsets have no DST rules and mean the opposite sign in PostgreSQL | D-60 |
| 3 | Add the E2E ledger check described in section 2 | It did not exist | D-61 |
| 4 | "Learning" count = active Learning and Relearning cards, due now or later (AC-6) | The PRD does not define it | D-62 |

Sections 5.C–5.H are recorded as D-55 (review answering), D-56 (conversion), D-57 (boundaries and locks), and D-58 (schema).

---

## 5. Correctness design

### A. Time zones and local days

- A pure helper, `localDayStart(now, zone)`, uses `Temporal` in Node. PostgreSQL only compares `timestamptz` values, so the two systems cannot disagree.
- **Contract change (Identity, owned by step 4.1).** `timezoneSchema` in `shared/contracts/settings.ts` accepts only zone names that Node resolves, and rejects offsets. The API, the settings form, and the browser reporter share this schema. No migration is needed.
- **Initial detection.** If the browser reports nothing usable, the value stays unset and `Europe/Warsaw` applies. Settings already shows this to the user.

| Value already stored | Handling |
| --- | --- |
| Named zone, including old names such as `Europe/Kiev` | Works unchanged |
| Offset such as `+02:00` | Still honoured exactly as stored. The settings form asks for a named zone at the next save |
| Name Node cannot resolve (only possible through manual SQL) | Never replaced. The queue and new-card answers return `409 timezone_unsupported`, and the UI links to settings. Answers to due cards still work |

- Changing the zone recalculates today's count at once. This can free or use up new-card slots, which is accepted.

### B. Daily new-card limit

Introductions today are the log rows with `state_before = New` since the local day start. **Documented MVP limitation:** deleting an item deletes its logs, so a new-card slot it used today becomes free again. There is no separate introduction ledger.

### C. Review submission identity and replay

A submission is identified by **user, `clientReviewId`, card, expected version, and rating**. `durationMs` is not part of the identity; the first value is kept.

```text
POST /api/review/answers
  { clientReviewId, cardId, expectedVersion, rating: 1..4, durationMs? }
200
  review: { cardId, rating, reviewedVersion, stateAfter, dueAfter, reviewedAt, replayed }
  queue:  current queue, always computed after the review
```

| Situation | Result |
| --- | --- |
| Same id, all fields equal | `200` with the recorded outcome and `replayed: true`. No new log |
| Same id, different card, rating, or version | `409 review_id_reused` |
| Replay after later reviews of the card | `200` with the **original** outcome. The card is not touched |
| Replay after the item was archived | `200`, because the review did happen |
| Retry after the item was deleted | `404`. The logs are gone, and nothing is recreated |

**The client cannot go backwards.** `review` is a historical record and is never used as card state; the screen is drawn only from `queue`. The client sends one answer at a time, drops queue responses older than the last one applied, and ignores a card entry with a lower version than it has seen.

### D. Eligibility, checked inside the answer transaction

One `READ COMMITTED` transaction, owned by review:

1. Take the per-user advisory lock, in its own namespace like `LLM_LEDGER_LOCK` in `server/core/modules/llm/infrastructure/drizzle-llm-store.ts`.
2. Look up `clientReviewId`. If found, replay or refuse as in C. This comes first, so replays always work.
3. Lock the card by id and user (`404` if none). Read `now` from the `Clock`.
4. Refuse when suspended (`card_suspended`), when the version differs (`card_changed`), or when `due_at > now` (`card_not_due`).
5. For a new card, count today's introductions and refuse at the limit (`new_limit_reached`).
6. Schedule, update the card, increase its version, append the log.

All refusals are `409`. Queue order is a presentation rule: any eligible card may be answered. The queue response includes the server's time, so the client waits for learning cards without trusting its own clock.

**Card versions and lifecycle [AC-3].** Archiving and unarchiving increase the card version when the lifecycle state actually changes (a repeated archive of an archived item changes nothing), so a submission prepared before the change fails with `card_changed`. They never change any FSRS scheduling field.

### E. Translation provenance

- The server stores **exactly** the text the user confirmed. It validates length and blank input, but never rewrites or replaces the text.
- `generated` means: when saved, the text equalled the active dictionary translation for that lexeme and language. `edited` means everything else.
- **Limitations, documented:**
  - If the dictionary translation changed between lookup and save, an untouched AI text is marked `edited`. The only effect is one extra confirmation before a later conversion.
  - A typed text that happens to equal the dictionary is marked `generated`.
- `PATCH` with a changed translation sets `edited`. An unchanged text leaves the source as it was.
- The request carries the language the user saw. If settings now differ, saving returns `409 translation_language_changed`.

### F. Translation conversion

The proposal is the existing `lexeme_translations` row. Its revision increases on every invalidation, and a row is only refilled at the new revision. Lexeme, language, and revision therefore identify one text, and no proposal table is needed.

```text
POST /api/vocabulary/:id/translation-preview        body: {}
200 { itemId, itemVersion,
      current:  { text, language, source },
      proposal: { text, language, revision },
      requiresOverwriteConfirmation }

PUT /api/vocabulary/:id/translation
    { expectedVersion, confirmOverwriteEdited,
      proposal: { text, language, revision } }
200 the updated item
```

**Preview** reads the active translation in the current settings language. On a miss it makes one `short_translation` call that counts toward the lookup quota, then reads the stored row again. It never changes the item. An item already in that language returns `409 already_in_language`.

**Confirm** never calls the LLM and never touches the card:

| Check | Failure |
| --- | --- |
| Item exists and belongs to the user | `404` |
| `expectedVersion` matches, with the item row locked | `409 item_changed` |
| Proposal language equals the current settings language | `409 translation_language_changed` |
| Dictionary row is active, with the same revision **and** text | `409 proposal_changed` |
| Source is not `edited`, or `confirmOverwriteEdited` is true | `409 overwrite_confirmation_required` |

**Consistency boundary [AC-2].** The dictionary revision and text are validated at the dictionary read that immediately precedes the vocabulary transaction; they are not re-read inside it. No transaction holds a lock while waiting for a second connection. An invalidation between that read and the item update is not detected: the item receives the text that was active at the read, which PRD 4.1 allows (the invalidation counts as happening after the confirmation). This small race is an accepted MVP limitation. No extra locking or proposal storage is added to remove it.

### G. FSRS persistence

API compatibility was checked by **reading** the 6.0.1 source, not by running it. The source suggests `scheduleStatus` follows from `state`, and `scheduledDays` from the two timestamps. Step 4.1 must prove it:

- Run each review sequence twice: once in memory, once through our stored form between every review. Cards, logs, and previews must be identical at each step.
- Cover every rating sequence up to five reviews, all four states, every learning and relearning step, on-time and late reviews, UTC midnight, and a retention change mid-sequence.
- If anything differs, the missing field becomes a column **before** step 4.2. Step 4.2 repeats the check through real database columns.

Known library behavior to pin in tests: elapsed time counts **UTC calendar dates**, and a review dated before the previous one throws. The adapter therefore never passes a time earlier than `lastReviewAt`.

Preview and answer use the same function. The result equals the preview while the card version, retention, and UTC date are unchanged. Otherwise the server's result wins.

### H. Module boundaries, transactions, and locks

| Transaction | Owner | Locks, in order |
| --- | --- | --- |
| Save | vocabulary | new items (lemma, then form) → new cards |
| Archive, unarchive | vocabulary | item → card (card version increases on a state change, AC-3) |
| Delete | vocabulary | item → card → logs, by cascade |
| Edit, confirm conversion | vocabulary | item |
| Answer | review | user advisory lock → card |

- One global order: **advisory lock → item → card → log**. Answering never locks an item, and vocabulary never takes the advisory lock, so no cycle is possible.
- The card-content port is defined by review and implemented by vocabulary. It runs **after** the answer transaction commits, as a plain read without row locks.
- Vocabulary changes cards only through the transaction-bound `create`, `suspend`, and `resume` functions that review exports.
- Vocabulary may read `cards` in one documented, select-only query file, for sorting and displayed card data. A lint rule blocks importing review's tables anywhere else in vocabulary. History comes from review's public API.

### Schema (migration `0003`, new tables only)

| Table | Changes from ARCHITECTURE 7.4–7.5 |
| --- | --- |
| `vocabulary_items` | Add `lemma`, `pos`, `discriminator`, `form_key`, `form_tags` (jsonb), `version`. Remove `translation_updated_at`. Form uniqueness becomes `(user_id, lexeme_id, form_key)`. Add `UNIQUE (id, user_id)` |
| `cards` | Add `version`. Rename `due` to `due_at`, `learning_steps` to `learning_step`. Foreign key `(vocabulary_item_id, user_id)`. Add `UNIQUE (id, user_id)` |
| `review_logs` | Add `card_version`, `state_after`, `learning_step_before`, `learning_step_after`, `desired_retention`. Foreign key `(card_id, user_id)`. Add `UNIQUE (card_id, card_version)` |

### I. Test and evaluation safety

**Kept unchanged:** the effective-environment check, removal of every `OPENAI_*` variable for the E2E server, pinned limits, and startup refusal of the E2E bypass with a real provider or key. Also kept: the paid-call safety tests, and the database name, host, and live-connection checks.

**Reset paths audited:**

| Path | Caller | Effect of the new foreign keys |
| --- | --- | --- |
| `resetLlmAndDictionaryTables` | `tests/e2e/global-setup.ts` | **Breaks:** no `CASCADE` |
| `resetLlmAndDictionaryTables` | `tests/eval/live/run-live-stage.ts` | **Breaks:** same function |
| `resetDatabase` | Integration suites | Works through `CASCADE`, but should name the new tables |

Fix in step 4.2: list the new tables explicitly and still avoid `CASCADE`, so a future unlisted table fails loudly. The evaluation path is verified offline, by an integration test that calls the same reset on a populated test database.

---

## 6. Implementation steps

Documents change in the same step as the behavior.

### Validation strategy (owner direction, 2026-12-21; replaces "every step runs the full suite")

Testing is risk-based and sized to the MVP.

- **Within a step:** write tests for our own code and assumptions (adapters, persistence, contracts, transactions, authorization), not for third-party internals. Use representative cases instead of exhaustive permutations. While debugging, run only the relevant test files. Do not rerun the full suite after each individual fix. Run `pnpm lint` and `pnpm typecheck` once the implementation is stable.
- **Integration milestones:** run the broader regression checks (`pnpm test`, and Playwright for the affected flows) when a step joins layers. These are the end of 4.5 (schema, vocabulary, conversion, and answering joined), and 4.8 and 4.9 (UI flows). A step names any focused extra check it needs, such as the production build check in 4.1.
- **Phase closeout (4.10):** full validation with `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm test:e2e`.
- **Always:** keep every security, database, and LLM safety guard. Never delete, skip, or weaken a meaningful test to get a pass. If a test still fails after two focused repair attempts, report it instead of continuing to debug.
- The **Tests** and **Extra commands** lines in each step below are read under this policy.

### 4.0 Baseline, decisions, housekeeping

- **Scope:** run the full existing suite. Record decisions from D-51 onward, close OD-02 and OD-05, update R-12. Fix the stale text and wrong references from section 3. Delete the two patch files. Persist this plan.
- **Depends on:** owner go-ahead (given 2026-12-20).
- **Files:** AGENTS.md, README.md, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, schema comments, the patch files, this plan.
- **Accept when:** the suite is green or failures are reported, and no document contradicts the approved scope.
- **Tests:** existing suite, including `pnpm test:e2e`.
- **Risks:** an existing failure surfaces. Report it; do not fix it here.
- **Excludes:** behavior, dependencies, PRD scope.

### 4.1 Scheduler and time foundations

- **Scope:** install `ts-fsrs`; `Scheduler` port, FSRS-6 adapter, and stored card form; `localDayStart`; narrower time zone contract; `ConflictError` with `409` mapping; lint rules for `ts-fsrs` imports and `Temporal.Now`. Load the FSRS model at server start and log the scheduler version.
- **Depends on:** 4.0.
- **Files:** `server/core/modules/review/**`, `server/core/shared/`, `shared/contracts/settings.ts`, `app/plugins/report-timezone.client.ts`, `server/utils/api-error-mapping.ts`, `server/core/container.ts`, `server/plugins/container.ts`, `eslint.config.mjs`, `package.json`, lockfile.
- **Accept when:**
  - the round-trip tests in 5.G pass or the schema is revised, and the built production server logs that the FSRS-6 model loaded;
  - **[AC-4] Temporal runtime compatibility** is verified against the declared Node.js version (`engines` in `package.json`, `.node-version`), the CI configuration, the Docker configuration if present, and the Nitro production runtime (the built `.output` server). Native `Temporal` in the local environment alone is not sufficient evidence. No polyfill is added unless an actual compatibility requirement is identified.
- **Tests:**
  - Fixed-timestamp results for every rating in every state; preview equals answer; all of 5.G.
  - Local midnight to the millisecond, both DST changes, a zone whose DST change skips midnight, zone changes, old names, offsets, and unresolvable names.
  - An integration cross-check of `localDayStart` against PostgreSQL for a fixed list of common zones.
  - The startup log line in `tests/build/production-build.test.ts`; existing settings E2E.
- **Extra commands:** `pnpm test:build` (production build and its checks, including the FSRS-6 startup line); the full Playwright suite is not needed for this step (validation strategy above).
- **Risks:** the library behaves differently from its source reading. This step shows it before any table exists.
- **Excludes:** tables, queue, parameter optimization, FSRS-7.

### 4.2 Schema, migration, and test resets

- **Scope:** the three tables as migration `0003`, reviewed as SQL. Update both reset functions. Add the E2E ledger teardown.
- **Depends on:** 4.1, which fixes the persisted fields.
- **Files:** `server/core/db/schema/{vocabulary,review,index}.ts`, `drizzle/0003_*`, `tests/support/reset-database.ts`, `tests/e2e/global-teardown.ts`, `playwright.config.ts`, schema tests.
- **Accept when:**
  - the migration only creates tables and applies to empty and Phase 3 databases. **The full existing E2E suite passes in this step**, twice in a row, so setup also runs on a used database;
  - **[AC-1] E2E ledger safety:** no intermediate database reset can erase evidence of real model usage before it is checked (any reset that runs during or between E2E runs either checks the ledger first or does not touch `llm_usage`). The final ledger assertion connects to the guarded test database (`requireTestDatabaseUrl` and `assertConnectedToTestDatabase`) and runs even when individual tests fail. It is an additional detection mechanism; the preventive environment and startup guards in 5.I stay unchanged.
- **Tests:**
  - Every check, unique index, and foreign key; rejected owner mismatches; blocked dictionary deletes; cascades.
  - Both resets on populated vocabulary, cards, and logs, keeping users and sessions where promised; both still refuse a non-test database.
  - FSRS round trip through real columns. Offline evaluation tests.
  - The ledger teardown fails on a seeded non-`fake:` row and runs after a deliberately failing test.
- **Extra commands:** `pnpm test:e2e`.
- **Risks:** a wrong column is costly once applied. Fix it with a new migration, never by editing.
- **Excludes:** use cases, changes to existing tables, live evaluation.

### 4.3 Vocabulary use cases

- **Scope:** save, list, detail, edit, archive, unarchive, delete; a narrow `UnitOfWork`; review's card lifecycle functions; a dictionary function that reads the data for a save.
- **Depends on:** 4.2.
- **Files:** `server/core/modules/vocabulary/**`, `server/core/modules/review/index.ts`, `server/core/modules/dictionary/**`, `server/core/container.ts`, `server/core/db/client.ts`, `eslint.config.mjs`.
- **Accept when:**
  - an item never exists without its card, repeated saves return the existing item unchanged and flag archived ones, and everything is scoped by user;
  - **[AC-3] Card lifecycle versions:** archiving and unarchiving increase the card version when the lifecycle state changes, invalidating previously issued review submissions, and preserve every FSRS scheduling field;
  - **[AC-5] Form readings:** the server resolves all known grammatical readings for the selected lexeme and normalized spelling from the dictionary when it builds the saved snapshot. It does not rely only on the subset of `wordFormIds` the client sent.
- **Tests:** rollback when card creation fails; parallel "save both"; `psa` with one or two readings; a form spelled like its lemma; missing translation; translation changed or invalidated between lookup and save; language mismatch; version conflict; search wildcards; Polish alphabetical order; other users' items.
  - **[AC-3]** archive, unarchive, then a submission using the pre-archive card version → `409 card_changed`, with all FSRS fields unchanged (the submission itself is exercised once 4.5 exists; until then the test asserts the version change and the unchanged fields).
  - **[AC-5]** saving the same spelling through different grammatical readings (for example `psa` as genitive and as accusative of `pies`, sent with only one of the two `wordFormIds`) yields one form item whose snapshot holds every known reading.
- **Risks:** the Polish collation may be missing from the database image. The integration test checks it.
- **Excludes:** conversion, HTTP, reviews, bulk actions.

### 4.4 Translation conversion

- **Scope:** preview and confirm as in 5.F, and one dictionary function to get or fetch a short translation. It reuses `saveTranslations` and `shortTranslation` as `server/core/modules/dictionary/application/lookup-word.ts` does.
- **Depends on:** 4.3.
- **Files:** vocabulary and dictionary `application/` and `infrastructure/`.
- **Accept when:**
  - a cached translation costs no quota, a miss costs one lookup, confirm makes no LLM call, and the card row is identical before and after;
  - **[AC-2] Consistency boundary:** the dictionary revision and text are validated at the dictionary read immediately preceding the vocabulary transaction. The race between that read and the item update is documented as an accepted MVP limitation (ARCHITECTURE and DECISIONS describe the boundary accurately). No additional locking or proposal storage is introduced solely to remove it.
- **Tests:** every row of the confirm table; invalidation between preview and confirm, with and without a refill; quota, unavailable, and refusal; two parallel confirms, where exactly one wins.
- **Risks:** bypassing quota. All fetching stays in the existing gateway.
- **Excludes:** bulk conversion, prompt or model changes, live calls.

### 4.5 Review engine

- **Scope:** queue, counts, previews, answering, next due time, item history, and the card-content port.
- **Depends on:** 4.1–4.3.
- **Files:** `server/core/modules/review/**`, the content adapter in `server/core/modules/vocabulary/infrastructure/`, `server/core/container.ts`.
- **Accept when:**
  - queue order matches US-08, and 5.B, 5.C, 5.D, and 5.H hold under real concurrency;
  - **[AC-6] Counts:** "learning" counts active Learning and Relearning cards, whether due now or later. Suspended cards and cards of archived items are excluded from every active study count (due, learning, new remaining).
- **Tests (integration, with a short lock timeout so deadlocks fail fast):**
  - **Identity:** same submission twice in parallel; same id with another card, rating, or version; replay after later reviews, after archiving, and after deletion.
  - **Eligibility:** direct submissions for learning and review cards that are not due; a card due exactly now; suspended card; stale version with a new id; limit of 0; **[AC-3]** a submission using the pre-archive version after archive and unarchive.
  - **Limit:** two new cards in parallel with one slot left; the slot freed by deletion; a new local day; a zone change.
  - **Races:** answer against archive, delete, and edit.
  - **[AC-6]** counts with Learning and Relearning cards due now and later, and with suspended and archived cards present.
- **Risks:** a later change breaks the lock order. The race tests and the documented order guard it.
- **Excludes:** undo, spacing out the lemma and form of one word, statistics, leech handling.

### 4.6 HTTP API and shared contracts

- **Scope:** the vocabulary and review endpoints of ARCHITECTURE section 5, with the contracts above. `GET /api/review/queue` accepts `limit=0` for counts only.
- **Depends on:** 4.3–4.5.
- **Files:** `shared/contracts/{vocabulary,review}.ts`, `server/api/vocabulary/**`, `server/api/review/**`, mappers in `server/utils/`.
- **Accept when:** handlers follow `defineApiHandler` → `requireUser` → `parseRequest` → one use case → explicit mapping, with strict schemas and `Cache-Control: private, no-store`.
- **Tests:** per endpoint: 401, 400, 404 for another user's item, success, and each `409` code. Origin checks on the new `PUT` and `DELETE` routes.
- **Extra commands:** `pnpm test:e2e`.
- **Risks:** a leaked internal field. Strict response schemas fail the contract test.
- **Excludes:** `/api/stats/overview`, dictionary contract changes.

### 4.7 Vocabulary UI

- **Scope:** save dialog on search results; `/vocabulary` with search, filters, and sorting; `/vocabulary/[id]` with edit, note, conversion, archive, delete, card state, and history; navigation link.
- **Depends on:** 4.6 and the owner's vocabulary frames.
- **Files:** `app/pages/vocabulary/`, `app/components/vocabulary/`, `app/components/dictionary/LexemeResult.vue`, `app/composables/use-vocabulary-api.ts`, locale and layout files.
- **Accept when:** US-06, US-07, US-11, and US-14 work at 360 px and on desktop, conflicts show a clear message with fresh data, and deviations from the frames are listed.
- **Tests:** Playwright on both viewports: save lemma, form, and both; duplicate and archived duplicate; edit; conversion with the overwrite warning; archive and unarchive; delete; language badge. The existing "no Save button" assertion changes; its audio part stays.
- **Extra commands:** `pnpm test:e2e`.
- **Risks:** late frames delay this step only.
- **Excludes:** audio, React code or dependencies, saving from the details page, bulk actions, an "already saved" mark in search.

### 4.8 Review UI

- **Scope:** `/review`: front, reveal, four ratings with intervals, waiting learning cards, "All done for now", keyboard shortcuts.
- **Depends on:** 4.6, 4.7, and the owner's review frames.
- **Files:** `app/pages/review.vue`, `app/components/review/`, `app/composables/use-review-api.ts`, locale and layout files.
- **Accept when:** one `clientReviewId` is created per shown card and reused on retry, the rules in 5.C prevent going backwards, and shortcuts are ignored while typing.
- **Tests:** Playwright on both viewports: full session; double tap; lost response then retry; responses arriving out of order; stale second tab; limit reached; empty queue. Due cards are seeded through a helper that uses the live test-database check.
- **Extra commands:** `pnpm test:e2e`.
- **Risks:** tests waiting on real time. Seeded due dates avoid it.
- **Excludes:** undo, free practice, reverse cards, offline use.

### 4.9 Dashboard counts

- **Scope:** replace the placeholder with due, learning, and new-remaining counts and a link to review.
- **Depends on:** 4.6 and 4.8.
- **Files:** `app/pages/index.vue`, locale file, affected E2E tests.
- **Accept when:**
  - counts match the review page, and the app never redirects to review by itself (D-18);
  - **[AC-6]** "learning" shows active Learning and Relearning cards, due now or later; suspended and archived cards are excluded from the active study counts.
- **Tests:** Playwright for zero, due, and limit-reached states, plus a learning card that is not yet due and an archived item that must not be counted (AC-6).
- **Extra commands:** `pnpm test:e2e`.
- **Risks:** low.
- **Excludes:** everything else in US-10.

### 4.10 Final validation and documentation

- **Scope:** full suite, security review of the new endpoints, final documentation pass, operator SQL.
- **Depends on:** all earlier steps.
- **Files:** AGENTS.md, README.md, `docs/*`, `docs/operations.sql` and its test.
- **Accept when:** all checks pass, documents describe what was built, and the limitations in 5.B, 5.E, and 5.F (AC-2) are listed.
- **Tests:** full suite, `operations.sql` blocks, production build test.
- **Extra commands:** `pnpm test:e2e`.
- **Risks:** late findings. Fix with a failing test first, or record them.
- **Excludes:** new features, deployment, live evaluation.

---

## 7. Remaining open points and risks

**Open, not blocking backend steps:** the vocabulary and review frames, needed before 4.7 and 4.8. The owner provides them before the relevant UI steps; their absence does not block steps 4.1–4.6.

| Risk | Mitigation | DECISIONS |
| --- | --- | --- |
| The stored FSRS fields prove insufficient | Found in 4.1. Columns are added before the migration exists | R-29 |
| `.env` selects OpenAI with a real key | All guards in 5.I stay, plus the new ledger check. New test processes set the fake provider explicitly | R-27, D-61 |
| The installed Node changes time zone data | Fixed-date tests and the PostgreSQL cross-check show it | R-12 |
| Day-long intervals become due at the same time of day, so evening reviews trickle in | Follows the PRD rule (due time ≤ now). Revisit after real use | R-30 |
| FSRS counts UTC dates, so its day changes at 01:00 or 02:00 in Warsaw | Documented. Can shift an interval slightly, never loses a review | R-31 |
| Merging duplicate lexemes must now repoint saved items | Stays a manual operator procedure. `RESTRICT` blocks accidental loss | R-09 |
| With fuzz off, words saved together stay due together | Can be enabled later as a configuration change | R-32 |
| Documented MVP limitations (5.B deleted items, 5.E provenance, 5.F conversion race) | Listed in DECISIONS and in the 4.10 documentation pass | R-33 |
| Polish collation missing from the database image | Integration test in 4.3 | R-34 |

---

## 8. End-to-end verification

1. `docker compose up -d db`, then `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm test:e2e`, with the fake provider.
2. Search `psa`, save both, and confirm two items and two new cards.
3. Review one card in two tabs at once. Exactly one log row must exist, and the second tab must refresh.
4. Submit a rating directly to the API for a card that is not due. It must return `409` and change nothing.
5. Set the new-card limit to 1 and answer two new cards from two tabs. One must be refused.
6. Change the language to Ukrainian. Saved items stay the same and show a badge. Convert one and confirm its due date did not move.
7. Archive, unarchive, and delete an item, checking the queue and counts each time.
8. Repeat the save and review flows at 360 px width.

---

## 9. Progress

- [x] **4.0 Baseline, decisions, housekeeping** (2026-12-20): baseline suite green before and after; D-51–D-62 recorded; OD-02 and OD-05 closed; R-12 updated; stale text and references fixed; patch files removed. Accepted by the owner on 2026-12-21; committed as `bffa790`.
- [x] **4.1 Scheduler and time foundations** (authorized and implemented 2026-12-21): `ts-fsrs` 6.0.1 with FSRS-6 behind the `Scheduler` port, loaded and checked at startup; plan 5.G passed with no extra columns (R-29); `localDayStart` with native Temporal, AC-4 verified (D-59); named-zone-only contract (D-60); `ConflictError` → `409`; lint rules. Accepted by the owner on 2026-12-21.
- [x] **4.2 Schema, migration, and test resets** (authorized and implemented 2026-12-21): migration `0003` (three new tables only), verified on the Phase 3 and an empty test database; both resets name the new tables; E2E ledger check in setup (before the reset) and teardown, with an integration teardown that leaves the shared test database empty (D-58, D-61). Validation under the owner's 2026-12-21 direction: targeted integration tests, lint, typecheck, and two focused E2E runs (dictionary specs) instead of the full E2E suite twice. Accepted by the owner on 2026-12-21, including the remaining ledger limitation; committed as `415874c`.
- [x] **4.3 Vocabulary use cases** (authorized and implemented 2026-12-21): vocabulary module (save lemma/form/both with its card in one transaction, duplicate saves, list with search, filters, sorts, and paging, detail, edit, archive, unarchive, delete), narrow `UnitOfWork`, review's transaction-bound `create`/`suspend`/`resume`, dictionary `getSaveSource`, the select-only `cards` read file and its lint rule (D-54, D-57; implementation notes in D-54). Validation: `tests/integration/vocabulary.test.ts`, the vocabulary unit tests, lint, typecheck; no full suite (not a milestone step). Review history on the detail is left to 4.5 (review's public API). Accepted by the owner on 2026-12-21, with its three implementation decisions; committed as `5ed6c00`.
- [x] **4.4 Translation conversion** (authorized and implemented 2026-12-21): `previewTranslation` and `confirmTranslation` in vocabulary; dictionary `getOrFetchTranslation` (one gateway `short_translation` call on a miss, lookup quota) and read-only `getTranslation`; confirm checks under the item lock with the dictionary row read just before the transaction (AC-2), never calls the LLM, never touches the card (D-56; implementation note in D-56, ARCHITECTURE 6.6). Validation: `tests/integration/vocabulary-conversion.test.ts`, the vocabulary unit tests, the vocabulary and dictionary integration files, lint, typecheck. Accepted by the owner on 2026-12-21, with its two implementation decisions; committed as `16ae633`.
- [x] **4.5 Review engine** (authorized and implemented 2026-12-21): queue (US-08 order, interval previews, server `now`, `nextDueAt`), counts (D-62), answering in one transaction under the per-user advisory lock (replay, `review_id_reused`, `card_suspended`, `card_changed`, `card_not_due`, `new_limit_reached`), item history, the card-content port implemented by vocabulary, review settings through identity; AC-3 stale-submission check and AC-6 counts verified (implementation notes in D-55, D-62; ARCHITECTURE 6.5). Validation: `tests/integration/review.test.ts`, `review/application/use-cases.test.ts`, lint, typecheck, then one full `pnpm test` (integration milestone). That run found one stale assertion from step 4.2: `dictionary-llm-schema.test.ts` listed the tables before migration `0003`; it now includes the three D-58 tables. Accepted by the owner on 2026-12-24, with its five implementation decisions; the omitted separate lock timeout is accepted for now. Committed as `059317e`.
- [x] **4.6 HTTP API and shared contracts** (authorized and implemented 2026-12-24): `shared/contracts/{vocabulary,review}.ts`; the nine vocabulary and review endpoints of ARCHITECTURE section 5 (`defineApiHandler` → `requireUser` → `parseRequest` → one use case → explicit mapping in `server/utils/{vocabulary,review}-responses.ts`, `Cache-Control: private, no-store`); contract details in D-63. Validation (owner direction for this step): `tests/e2e/vocabulary-review-api.spec.ts` alone against the e2e build, lint, typecheck; no full suite, no production build check, no full Playwright run. Accepted by the owner on 2026-12-24; committed as `5e67d41`.
- [x] **4.7 Vocabulary UI** (authorized and implemented 2026-12-24): save section on each search result (lemma, form, or both; editable translation, typed by hand when missing; outcome per item, including existing and archived ones), `/vocabulary` (table with search, kind, part of speech, language, archive filter, sort, and paging, all in the URL; delete from a row), `/vocabulary/[id]` (translation and note edit, conflict message with fresh data, conversion dialog with the overwrite confirmation, archive, restore, delete, card information, review history), **My vocabulary** navigation entry; frames from the owner's screenshots, deviations in D-64. Validation (owner direction for this step): `tests/e2e/vocabulary.spec.ts` and `tests/e2e/dictionary.spec.ts` against the e2e build on both projects, lint, typecheck; no full suite, no production build check, no full Playwright run. Accepted by the owner on 2026-12-24; committed as `845b1e3`.
- [x] **4.8 Review UI** (authorized and implemented 2026-12-24): `/review` (front with the lemma hint on form cards; reveal with translation, readings, note, and the language badge on a mismatch; Again, Hard, Good, Easy with the server's interval previews; Space and 1–4; one `clientReviewId` per shown card, reused by "Send again" after a lost response; one answer at a time; stale queue responses and lower card versions dropped; refusals reload the queue with a message; loading, error, time zone, empty, and "All done for now" states with the next due time and a timed reload for learning cards), **Review** navigation entry; no review frames and no Figma access, so the existing app design is used (D-65). Validation (owner direction for this step): `tests/e2e/review.spec.ts` against the e2e build on both projects, lint, typecheck; no full suite and no full Playwright run, although the plan names 4.8 an integration milestone. Accepted by the owner on 2026-12-24, with its deviations and test gaps; committed as `fabc00a`.
- [x] **4.9 Dashboard counts** (authorized and implemented 2026-12-24): the dashboard's **Today's review** card with Due now, Learning, and New cards left today (each with a one-line explanation; the last one is the daily allowance, not the number of New cards, D-62), a **Start review** link, the "nothing due" and limit-reached messages, and loading, error with retry, and time zone states; counts from `GET /api/review/queue?limit=0`, loaded in the browser; no automatic redirect (D-18); no backend change; a word search field above the card that opens `/search?q=…` (added at owner review, from the Figma dashboard). No Figma access, so the existing app design is used (D-66). Validation (owner direction for this step): `tests/e2e/dashboard.spec.ts` and `tests/e2e/auth.spec.ts` against the e2e build on both projects, lint, typecheck; after the search field was added, lint and typecheck only, with its test and the full regression left to 4.10. Accepted by the owner on 2026-12-24, with all D-66 decisions; committed as `1ba0297`.
- [x] **4.10 Final validation and documentation** (authorized and implemented 2026-12-24): scope, ownership, database, and LLM safety review with no defects found; documentation pass; the `delete-account` operator block now describes the vocabulary and review cascade; limitations and deferred work listed in D-67. No application code changed. Full validation, one run each, all passed: lint, typecheck, unit (593 tests), integration (160, including every `operations.sql` block), production build check (6), and Playwright on both projects (123, including the dashboard search field). Not committed. Awaiting owner review.
