# Architecture: Polish Learning App

Status: Approved; implementation in progress (revision 4)
Last updated: 2026-12-24

Related documents: [PRD.md](PRD.md), [DECISIONS.md](DECISIONS.md), [../AGENTS.md](../AGENTS.md), [../README.md](../README.md)

This document describes the target architecture for the MVP. **Implemented so far:** Phase 1 (2026-11-09): project skeleton, Docker Compose PostgreSQL, Drizzle client and migration tooling, config parsing, composition root, `GET /api/health`, lint boundary rules, and test infrastructure. Phase 2 (2026-11-10): Better Auth with Google and the allowlist (section 8), the identity module (settings, allowlist), `GET /api/me`, `PATCH /api/settings`, the CSRF middleware, test-only session seeding, and the login, dashboard (placeholder), and settings screens. Phase 3 steps 3.0–3.1 (2026-11-14): the LLM evaluation kit, which includes draft prompts, accounting functions, the `LlmProvider` port with its OpenAI adapter, the model price table, and an offline-tested evaluation harness (`tests/eval/`). Step 3.2 (live evaluation, 2026-11-15 to 2026-11-20): models selected (D-42), details redesigned as v2 with compact paradigms (D-40), canonical tag convention applied to lookup and details (D-41), prompt baseline frozen with version fingerprints and reviewed fake-provider fixtures in `server/core/modules/llm/fixtures/` (D-43). Step 3.3 (2026-11-20): the `Clock` port (`server/core/shared/clock.ts`, fixed clock in `tests/support/fixed-clock.ts`), canonical JSON for cache keys (`server/core/shared/canonical-json.ts`), and the LLM errors with their 429/503/502 mappings. Step 3.4 (2026-11-20): migration `0002_dictionary_llm` with the dictionary and LLM tables (sections 7.3 and 7.6). Step 3.5 (2026-11-20): the LLM gateway (section 9.3, D-44, D-45) with config, fake provider, and the cache and ledger store. Step 3.6 (2026-11-21): the dictionary module (`server/core/modules/dictionary/`, D-46): `lookupWord` (projection reuse, cold lookup with adoption, at most one charged call per search), `getDetails` (details v2 through the gateway, no `word_forms` writes), `reportContent`, and revision-aware invalidation. Step 3.7 (2026-11-21): the dictionary and usage endpoints (section 5, D-47) and the E2E fake-provider invariant (section 13). Step 3.8 (2026-11-21): the search page, result cards, details page with paradigm tables, report dialog, and the usage card in settings (D-48). Step 3.9 (2026-11-21): this reconciliation (plan corrections C-1…C-15 applied below) and the operator SQL for the LLM and dictionary tables (section 16, `docs/operations.sql`). Step 3.10 (2026-11-21): the evaluation harness runs through the gateway as a system job, ending the D-38 exception (section 13, D-50). **Phase 3 is implemented and accepted by the owner**; known limitations are listed in DECISIONS (D-49, D-50, R-21, R-22, R-26, R-28). **Phase 4** (saved vocabulary and FSRS review, including the dashboard's study counts) was approved on 2026-12-20 (D-51–D-62; plan `.claude/plans/phase-4.md`); statistics are Phase 5. Step 4.1 (2026-12-21, accepted): the `Scheduler` port and its `ts-fsrs` 6.0.1 FSRS-6 adapter in `server/core/modules/review/` (D-52), loaded and checked at server start; `localDayStart` with native `Temporal` (D-59); named-zone-only time zone contract (D-60); `ConflictError` with its `409` mapping. Steps 4.2–4.9 (2026-12-21 to 2026-12-24, accepted): migration `0003` with `vocabulary_items`, `cards`, and `review_logs` (sections 7.4–7.5, D-58) and the E2E ledger check (D-61); the vocabulary use cases (6.4), translation conversion (6.6), and the review engine (6.5); their HTTP API (section 5, D-63); and the vocabulary, review, and dashboard screens (D-64–D-66). Step 4.10 (closeout, D-67) awaits owner review; known limitations are listed there. The UI was aligned with the Figma prototype on 2026-12-27 (theme, shell, and every screen; no API or schema change; D-68). Not built yet: statistics (the `stats` module and `GET /api/stats/overview`, Phase 5). Everything else is still the plan. Where a choice involves a real tradeoff, the alternatives are described so the decision can be revisited.

---

## 1. Overview

The app is a **modular monolith**: one Nuxt 4 application that serves the Vue frontend and the API (through Nitro), backed by one PostgreSQL database. Business logic lives in a framework-independent core under `server/core/`. Nitro route handlers are thin adapters around it.

```mermaid
flowchart LR
  subgraph browser [Browser]
    Pages --> Composables
  end
  Composables -->|"HTTPS JSON /api/*"| Handlers
  subgraph nitro [Nitro - server/api and server/middleware]
    Handlers
    AuthMount["Better Auth mount /api/auth/*"]
  end
  Handlers --> Container
  subgraph core [server/core - framework independent]
    Container["Composition root"] --> UseCases
    UseCases --> Ports
    Adapters -.implements.-> Ports
  end
  Adapters --> Postgres[(PostgreSQL 18)]
  Adapters --> OpenAI["OpenAI Responses API"]
  AuthMount --> Postgres
```

### 1.1 Technology baseline

Versions checked against official sources on 2026-11-08. Exact versions are pinned in `package.json` and `pnpm-lock.yaml`. Installed in Phase 1 (2026-11-09): nuxt 4.6.4, @nuxt/ui 4.12.0, tailwindcss 4.3.5, zod 4.6.7, drizzle-orm 0.45.4, drizzle-kit 0.31.11, pg 8.23.1, typescript 6.0.3, vue-tsc 3.3.14, vitest 5.1.0, @playwright/test 1.65.0, eslint 10.14.0, @nuxt/eslint 1.17.0, pnpm 12.18.0. Installed in Phase 3 (2026-11-14): openai 7.56.0 (D-37).

| Concern | Choice | Version line | Notes |
| --- | --- | --- | --- |
| Runtime | Node.js | 26.x LTS ("Lithium") | Active LTS since 2026-10-28 ([Node release schedule](https://github.com/nodejs/Release)). ts-fsrs v6 requires Node ≥ 24. |
| Package manager | pnpm | 12.x, pinned via `packageManager` | Node 26 no longer bundles Corepack; see README for installation (D-23). |
| Framework | Nuxt | 4.6.x (4.6.4 at time of writing) | 4.6.4 is a security release and bundles nitropack 2.13.6 ([releases](https://github.com/nuxt/nuxt/releases)). Nitro v2 / h3 v1 is the default server runtime. |
| UI | Nuxt UI | 4.x | Requires Nuxt ≥ 4.1; installed together with `tailwindcss` ([install guide](https://ui.nuxt.com/docs/getting-started/installation/nuxt)). |
| Styling | Tailwind CSS | 4.x | CSS-first config: `@import "tailwindcss"; @import "@nuxt/ui";` |
| Validation | Zod | 4.x (4.6.x) | Shared between client, server, and LLM structured outputs. |
| Database | PostgreSQL | 18.x (18.6) | Docker image `postgres:18.6`. Built-in `uuidv7()`. Volume path changed to `/var/lib/postgresql` in 18 ([image docs](https://hub.docker.com/_/postgres/)). |
| ORM | Drizzle ORM + drizzle-kit | 0.45.x stable (1.0 is at rc.5) | Driver: `node-postgres` (`pg`). See [DECISIONS.md](DECISIONS.md) OD-01. |
| Auth | Better Auth | 1.7.x | Core library mounted directly, Drizzle adapter, Google provider ([Nuxt integration](https://better-auth.com/docs/integrations/nuxt), [Google](https://better-auth.com/docs/authentication/google), [security](https://better-auth.com/docs/reference/security)). |
| Spaced repetition | ts-fsrs | 6.0.1 (exact pin) | v6 supports FSRS-3 … FSRS-7; `DefaultScheduler` defaults to FSRS-7 ([updates](https://open-spaced-repetition.github.io/ts-fsrs/updates/)), so FSRS-6 is selected explicitly (D-52, resolving OD-02). One dependency, `@open-spaced-repetition/srs-kit` (BSD-3-Clause); neither has install scripts. |
| LLM | OpenAI (`openai` SDK) | 7.56.0 (D-37) | Responses API, `responses.create()` + `zodTextFormat()` ([structured outputs](https://github.com/openai/openai-node/blob/main/docs/structured-outputs.md)); output validated by the adapter. |
| Type checking | TypeScript + vue-tsc | TS 6.0.x, vue-tsc 3.x | Not TS 7: the native compiler is not supported by `vue-tsc` / `nuxt typecheck` (D-23). |
| Unit/integration tests | Vitest | current | |
| E2E tests | Playwright | current | |

### 1.2 Approved dependencies

This list is the **single source of truth** for what may be installed during initial scaffolding without asking again (see [AGENTS.md](../AGENTS.md) section 6). Versions must stay within the major line in section 1.1, and the latest patch should be used.

| Kind | Packages | Purpose |
| --- | --- | --- |
| Runtime | `nuxt` | Framework (brings Vue, Nitro, h3, Vite) |
| Runtime | `@nuxt/ui`, `tailwindcss` | UI components and styling |
| Runtime | `@iconify-json/lucide` | Local icon set used by Nuxt UI (avoids runtime icon API calls) |
| Runtime | `zod` | Validation |
| Runtime | `drizzle-orm`, `pg` | Database access |
| Runtime | `better-auth` | Authentication |
| Runtime | `ts-fsrs` | Scheduling |
| Runtime | `openai` | LLM provider SDK |
| Dev | `typescript`, `vue-tsc`, `@types/node`, `@types/pg` | Type checking |
| Dev | `drizzle-kit` | Migrations |
| Dev | `vitest` | Unit and integration tests |
| Dev | `@playwright/test` | E2E tests (plus its browser download) |
| Dev | `eslint`, `@nuxt/eslint` | Linting, including boundary rules |

Also covered:

- Transitive dependencies of the packages above.
- Nuxt modules that `@nuxt/ui` registers itself (`@nuxt/icon`, `@nuxt/fonts`). `@nuxt/fonts` downloads DM Sans at build time, so the build needs network access; color mode is turned off (light theme only, D-68).
- The Better Auth CLI, run on demand with `pnpm dlx auth@<same version as better-auth>`. It is not added as a dependency.

Anything else needs approval: for example `@nuxt/test-utils`, `@vue/test-utils`, `happy-dom`, `@nuxtjs/i18n`, Pinia, date libraries, or any infrastructure client.

Deliberately **not** used: Redis, message queues, a separate API server (Fastify/Express), microservices, a client-side state library beyond Vue/Nuxt built-ins. Section 12 explains why.

---

## 2. Architectural principles

1. **Core is framework-independent.** `server/core/**` must not import `h3`, `nitropack`, `nuxt`, `#imports`, `#shared`, or Vue. It depends only on TypeScript, Zod, Drizzle, ts-fsrs, `openai`, and `better-auth` (the core library, which is itself framework-agnostic).
2. **Handlers are thin.** A Nitro handler only (a) authenticates, (b) parses and validates input with a shared Zod schema, (c) calls one use case, and (d) maps the result or domain error to HTTP.
3. **Ports at the edges of the core.** Use cases depend on interfaces (`VocabularyRepository`, `LlmGateway`, `MorphologyProvider`, `Scheduler`, `Clock`). Adapters implement them. This is what makes testing without a database or OpenAI possible, and what makes the morphology provider swappable.
4. **One composition root.** `server/core/container.ts` wires adapters to use cases from a plain config object. Nitro builds the container once per process. A future Fastify server would build the same container.
5. **Database is the only shared state, and it enforces integrity.** Uniqueness, ownership, and lexeme/form consistency are guaranteed by constraints, not only by application checks. The only in-memory state is the LLM single-flight map, which is an optimization and never needed for correctness.
6. **Authorization by construction.** Every use case that touches user data takes `userId` as an explicit argument, and every repository method filters by it.
7. **User data is never changed silently.** Saved translations, card content, and review history change only through an explicit user action.

### Tradeoff: single package vs pnpm workspace

| Option | Pros | Cons |
| --- | --- | --- |
| **Single Nuxt package with `server/core/` (chosen)** | One `package.json`, one tsconfig tree, no build orchestration, fastest to start. | Boundaries are enforced by lint rules, not by the package system. |
| pnpm workspace (`apps/web`, `packages/core`) | Hard boundaries; core can be published or reused by a Fastify app without moving files. | Extra tooling (TS project references, build or transpile of `packages/core`, Nuxt transpile config) for a project with a few users. |

The single package is enough while there is one deployable. When the backend is extracted (section 11), `server/core/` moves into `packages/core` mostly as-is, because it has no Nuxt imports.

---

## 3. Repository layout

Paths marked `(P1)`, `(P2)`, `(P3)` exist since that phase; the rest are planned.

```text
.
├─ app/                         # Nuxt 4 app directory (client + SSR) (P1)
│  ├─ pages/                    # index = dashboard, the default landing page (P1, D-18; review counts and search field 4.9); settings, login (P2); search, dictionary/[lexemeId] (P3); vocabulary/index, vocabulary/[id] (4.7); review (4.8)
│  ├─ components/               # dictionary/ (results, details, paradigm tables, report dialog), settings/LlmUsageCard (P3); vocabulary/ (4.7); review/ (4.8); shell/ (sidebar, top bar, tab bar), dashboard/, SearchBox (D-68)
│  ├─ composables/              # useUiStrings (P1); useAuth, useSettingsApi (P2); useDictionaryApi (P3); useVocabularyApi (4.7), useReviewApi (4.8); useAppNav, useQuickSearch, useReviewCounts (D-68)
│  ├─ locales/en.ts             # all UI strings (prepares later i18n) (P1)
│  ├─ layouts/                  # default.vue: sidebar from 1024 px, top bar and tab bar below, neither on /review below 1024 px (D-68); auth.vue: login
│  ├─ middleware/auth.global.ts # redirects signed-out users to /login, signed-in users away from it (P2)
│  ├─ app.config.ts             # Nuxt UI theme: colors and component shapes (D-68)
│  └─ assets/css/main.css       # Tailwind and Nuxt UI imports (P1); font, page colors, contrast adjustments (D-68)
├─ shared/
│  ├─ contracts/                # Zod request/response schemas used by client and server (P1: health.ts; P3: dictionary-api.ts, llm-usage.ts, details.ts, paradigm.ts)
│  └─ dictionary/               # pure grammar helpers shared by server and client: tags, discriminator, paradigm expansion, conditional, search query (P3, D-39)
├─ server/
│  ├─ api/                      # thin Nitro handlers (see section 5) (P1: health.get.ts; P2: me, settings; P3: dictionary/*, llm/usage)
│  │  └─ auth/[...all].ts       # Better Auth mount (P2)
│  ├─ middleware/               # origin check for mutating /api requests (never reads the body) (P2)
│  ├─ plugins/container.ts      # builds the container at startup, disposes it on close (P1)
│  ├─ utils/                    # useContainer() (P1); requireUser, defineApiHandler, error mapping (P2); parseRequest, response mappers (P3)
│  └─ core/                     # framework-independent code (no Nuxt/h3 imports)
│     ├─ container.ts           # composition root (P1)
│     ├─ config.ts              # typed config parsed from process.env with Zod (P1, D-24)
│     ├─ auth/                  # betterAuth() instance factory, allowlist hooks
│     ├─ db/
│     │  ├─ client.ts           # pg Pool + drizzle() (P1)
│     │  ├─ health.ts           # database health check (P1)
│     │  └─ schema/index.ts     # schema entry; one file per module + auth.ts (P2: auth, identity; P3: dictionary, llm)
│     ├─ shared/                # errors, Clock, canonical JSON, text normalization (P3); ConflictError, localDayStart (P4, D-59)
│     └─ modules/
│        ├─ identity/           # settings, allowlist (P2)
│        ├─ dictionary/         # lookup, details, reports, projections, invalidation (P3, D-46)
│        ├─ vocabulary/
│        ├─ review/             # cards, FSRS scheduling, review queue (P4: Scheduler port + ts-fsrs FSRS-6 adapter, D-52)
│        ├─ stats/
│        └─ llm/                # gateway, providers (OpenAI, fake), cache and ledger store, quotas, prompts, usage summary (P3)
├─ drizzle/                     # generated SQL migrations (committed) (P2: 0000, 0001; P3: 0002)
├─ docs/operations.sql          # operator procedures (section 16); every block runs in an integration test (P2, P3)
├─ docker/postgres/initdb/      # first-start init scripts, creates <db>_test (P1)
├─ tests/
│  ├─ support/                  # test DB guards (URL and live connection), migration helper, E2E server env (P1, P3)
│  ├─ integration/              # Vitest against Docker Postgres (P1)
│  ├─ build/                    # production build safety checks (P2)
│  ├─ eval/                     # LLM evaluation harness, through the gateway as a system job; offline tests in `pnpm test`, paid stages owner-run only (P3, D-50)
│  └─ e2e/                      # Playwright, desktop + mobile projects (P1)
├─ docker-compose.yml           # (P1)
├─ drizzle.config.ts            # (P1)
├─ eslint.config.mjs            # includes the boundary rules of AGENTS.md section 3 (P1)
├─ nuxt.config.ts               # (P1)
├─ vitest.config.ts             # projects: unit, build, integration (P1); vitest.eval.config.ts for paid stages (P3)
├─ playwright.config.ts         # (P1)
└─ .env.example                 # (P1)
```

Unit tests are colocated with the code they test (`*.test.ts` under `server/core/` and `shared/`).

Each module under `server/core/modules/<name>/` has the same internal shape:

```text
<module>/
├─ domain/          # entities, value objects, pure functions, domain errors
├─ application/     # use cases + port interfaces (e.g. VocabularyRepository)
├─ infrastructure/  # Drizzle repositories, external adapters
└─ index.ts         # public API of the module (use case factories, types)
```

Why `server/core/` is inside `server/`: Nitro only auto-scans `server/api`, `server/routes`, `server/middleware`, `server/plugins`, and auto-imports `server/utils`. `server/core` is neither scanned nor auto-imported, so all imports there are explicit, which is what makes it portable.

Contracts in `shared/contracts/` are plain Zod and TypeScript. The client imports them through Nuxt's `#shared` alias. `server/core` imports them with relative paths so it doesn't depend on a Nuxt alias.

---

## 4. Module boundaries

| Module | Responsibility | Owns tables | Depends on |
| --- | --- | --- | --- |
| `identity` | User settings, allowlist, "who am I" | `user_settings`, `allowed_emails` (plus Better Auth tables, owned by `auth`) | shared |
| `dictionary` | Lookup (normalize, analyze, translate), details, lexeme identity, problem reports, invalidation. **Implemented (P3, D-46)** | `lexemes`, `word_forms`, `morph_lookups`, `morph_lookup_results`, `lexeme_translations`, `content_reports` | llm, shared. The translation language is passed in by the caller (the API handler reads it from identity's settings), so dictionary does not depend on identity (D-46, plan C-12) |
| `vocabulary` | Saving lemma/form/both, translation snapshots, listing, editing, re-translation, archiving, deleting | `vocabulary_items` | dictionary (read lexeme/form/translation by id), review (create/suspend cards), shared |
| `review` | Cards, FSRS scheduling, review queue, answers | `cards`, `review_logs` | identity (settings), shared |
| `stats` | Read-only aggregates over review data | none (reads `cards`, `review_logs`, `vocabulary_items`) | shared |
| `llm` | `LlmGateway`, OpenAI and fake providers, prompts, cache, single-flight, usage ledger, quotas, usage summary. **Implemented (P3, D-44, D-45)** | `llm_cache`, `llm_usage` | shared. Per-user limit overrides, which would have needed identity, are deferred (plan P-7, D-49) |

FSRS-scheduled review is the **only** study mode in the MVP (D-19). There is no separate practice model. `cards` and `review_logs` are the whole learning data model.

> **Phase 4 (approved 2026-12-20, D-57; implemented in steps 4.3–4.5).** Transaction ownership and one global lock order (advisory lock → item → card → log); vocabulary changes cards only through transaction-bound `create`, `suspend`, and `resume` functions exported by review; a card-content port defined by review and implemented by vocabulary (no import cycle); and one documented, select-only exception that lets vocabulary read `cards` for sorting and display. The `stats` module is Phase 5 (D-51); the dashboard's study counts come from review (D-62).

Rules:

- A module calls another module only through that module's `index.ts` exports, never by reaching into its `domain/` or `infrastructure/`.
- Modules do not query other modules' tables directly. Two read-only exceptions: vocabulary may read `cards` in one select-only file (D-57, above), and `stats` (Phase 5) is an explicitly read-only reporting module and may read `review` and `vocabulary` tables.
- Cross-module writes that must be atomic (for example "save vocabulary item + create card", Phase 4) go through a `UnitOfWork` port that passes one Drizzle transaction to the repositories involved. The LLM cache insert and the dictionary projections are **not** such a write: the dictionary module projects the stored output in its own transaction after the gateway has committed, and a failed projection rebuilds itself from the cache at no LLM cost (plan P-1, C-1; D-46).
- These rules are enforced with ESLint `no-restricted-imports` patterns (no extra dependency) and checked in code review.

```mermaid
flowchart TD
  vocabulary --> dictionary
  vocabulary --> review
  dictionary --> llm
  review --> identity
  stats -.read only.-> review
  stats -.read only.-> vocabulary
```

---

## 5. HTTP API surface (MVP)

All endpoints are JSON, under `/api`, and require an authenticated session except `/api/auth/*` and `/api/health`. Request and response bodies are defined in `shared/contracts/`.

| Method | Path | Use case | LLM? |
| --- | --- | --- | --- |
| GET | `/api/health` | Readiness: `{ status, database }`, 503 when the database is down; no error details (D-26). **Implemented** | no |
| `*` | `/api/auth/*` | Better Auth (sign-in, callback, session, sign-out). **Implemented** | no |
| GET | `/api/me` | Current user and settings. **Implemented**. LLM usage is a separate endpoint (plan P-6), so `/api/me` stays cheap on every navigation | no |
| PATCH | `/api/settings` | Update settings (partial, `.strict()`). **Implemented** | no |
| POST | `/api/dictionary/lookup` | Search: analyses + short translations. **Implemented** (`shared/contracts/dictionary-api.ts`) | maybe (cache miss) |
| POST | `/api/dictionary/details` | Meanings, examples, forms for a lexeme in the current language. **Implemented** | maybe (cache miss) |
| POST | `/api/dictionary/reports` | Report a wrong AI result. **Implemented** | no |
| GET | `/api/llm/usage` | The caller's AI usage in the current UTC day. **Implemented** (`shared/contracts/llm-usage.ts`) | no |
| GET | `/api/vocabulary` | List with filter/sort/pagination. **Implemented** (`shared/contracts/vocabulary.ts`) | no |
| POST | `/api/vocabulary` | Save lemma / form / both (idempotent per natural key). **Implemented** | no |
| GET | `/api/vocabulary/:id` | Item detail, card state, review history. **Implemented** | no |
| PATCH | `/api/vocabulary/:id` | Edit translation/note, archive/unarchive. **Implemented** | no |
| POST | `/api/vocabulary/:id/translation-preview` | Proposed translation in the current language. **Implemented** | maybe (cache miss) |
| PUT | `/api/vocabulary/:id/translation` | Apply a confirmed re-translation. **Implemented** | no |
| DELETE | `/api/vocabulary/:id` | Delete item, card, logs. **Implemented** | no |
| GET | `/api/review/queue` | Today's counts + next cards with interval previews. **Implemented** (`shared/contracts/review.ts`) | no |
| POST | `/api/review/answers` | Record rating (idempotent per submission, D-55); returns the recorded review and the queue. **Implemented** | no |
| GET | `/api/stats/overview` | Dashboard aggregates | no |

Phase 4 (D-51) built the vocabulary and review endpoints, with the contracts in DECISIONS D-55 and D-56 and plan sections 5.C and 5.F; `GET /api/review/queue?limit=0` returns counts only, for the dashboard (D-62). `GET /api/stats/overview` is Phase 5.

Vocabulary and review endpoints (Phase 4 step 4.6, D-63). Same handler shape as the dictionary endpoints, with `server/utils/vocabulary-responses.ts` and `review-responses.ts` as the mappers. The translation language is read from settings, never accepted as the current language from the request. Every response sets `Cache-Control: private, no-store`.

- **Route and query input:** `:id` must be a UUID (`400`); another user's item or card is `404`. Query strings are strict: an unknown parameter is `400`. List: `search` (≤ 300 characters in transport; the module allows 100 after normalization), `kind`, `pos`, `language`, `archived` (`active` default, `archived`, `all`), `sort` (`added`, `due`, `alphabetical`), `limit` 1–100, `offset`. Queue: `limit` 0–50 (default 10).
- **Items** carry the snapshot (no `formKey`, no user id), `version`, and a `card` summary (`state`, `dueAt`, `reps`, `lapses`, `lastReviewAt`, `version`, `suspended`). Times are ISO 8601 UTC; card states are names (`new`, `learning`, `review`, `relearning`); ratings are 1–4.
- **Save** `{ lexemeId, wordFormId?, mode, translation, translationLanguage, sourceQuery? }`: `201 { items: [{ item, created }] }` when any item was created, `200` when all already existed.
- **PATCH** takes either `{ archived }` alone or `{ expectedVersion, translation?, note? }` with at least one field (`note: null` clears it); anything else is `400`. Both return the item.
- **Delete** answers `204` with no body. **Preview** takes `{}`; **confirm** `{ expectedVersion, confirmOverwriteEdited, proposal: { text, language, revision } }` returns the item.
- **Answer** `{ clientReviewId, cardId, expectedVersion, rating, durationMs? }`: `200 { review: { cardId, rating, reviewedVersion, stateAfter, dueAfter, reviewedAt, replayed }, queue }`; `queue` is the queue response or `null` (D-60). Refusals are `409` with the codes of D-55.

Lookup, details, and translation preview use `POST` even though they read, because a cache miss consumes quota and calls a paid API. Not exposing them as `GET` keeps them out of prefetching, link previews, and CSRF-by-image.

Dictionary and usage endpoints (Phase 3 step 3.7, D-47). Handlers follow `requireUser` → shared Zod schema (`.strict()`) → one use case → explicit field-by-field mapping (`server/utils/dictionary-responses.ts`, `llm-usage-response.ts`). Lookup and details read the translation language from the user's stored settings; it is never accepted from the request (D-46). Every response sets `Cache-Control: private, no-store`.

- **Lookup** `{ q }`: `q` is at most 300 characters (transport); the dictionary module enforces 1–100 code points after normalization. Both violations are `400 validation_failed` with issue path `q`. `status` is `ok` when there is at least one analysis and `no_result` otherwise (local reject of input without Latin letters, model refusal, not Polish, or a suggestion only). `isPolish` is `false` for local rejects and refusals. Partial success: analyses can come back with `translation: null` and `translationsUnavailable: { code: quota_exceeded | llm_unavailable | llm_failed, resetsAt? }` when the missing translations could not be fetched in this request. The response has no `confidence` (owner decision D-48; see 10.2).
- **Details** `{ lexemeId: uuid }`: unknown lexeme → `404`. `200 { status: 'ok', lexeme, language, source: 'ai', detailsId, details }`, where `details` is the Details v2 value (D-40) unchanged. A cached model refusal is `200 { status: 'no_details', … }`, because retrying would return the same cached answer. `detailsId` (the cache entry id) is the report target for the entry.
- **Reports** `{ targetType, targetId (≤ 80), reason? (≤ 500 code points, nullable) }`: `201 { id }` for a new report, `200 { id }` when the caller already has an open report on the target. Reports are per user; there is no read endpoint. Malformed target → `400`, missing target → `404`.
- **Usage**: `{ day, resetsAt, available, lookups: { used, limit, available }, details: { used, limit, available }, tokens: { used, limit } }`. A bucket is `available` exactly when the gateway's reservation decision would admit the **cheapest possible** request (1 token, 1 µUSD) and the kill switch is on. It is not a guarantee: the next request's estimate is unknown here, so a larger request can still get `429`/`503`. Top-level `available` = either bucket is available. Global budget amounts are never returned. The summary is read-only and takes no lock; the reservation stays authoritative.

Error responses share one body, `{ error: { code, message, issues?, resetsAt? } }` (`shared/contracts/errors.ts`), produced only by `server/utils/api-error-mapping.ts`. Implemented mappings: validation `400 validation_failed` (with `issues`), `404 not_found`, `409` with the conflict's own code (`ConflictError`, Phase 4: for example `timezone_unsupported`, `card_changed`, `item_changed`; the codes are a closed union in `server/core/shared/errors.ts`), other domain errors `400`, `429 quota_exceeded` (`QuotaExceededError`; `resetsAt` = ISO 8601 UTC start of the next quota day, included only when known), `503 llm_unavailable` (`LlmUnavailableError`: kill switch or global budget, one generic message for both), `502 llm_failed` (`LlmFailedError`: provider failure or unusable output), and `500 internal_error` for anything unexpected. LLM errors use fixed client messages: internal reasons, provider messages, and stack traces never reach the client.

---

## 6. Request flows

### 6.1 Sign-in (Google OAuth through Better Auth)

```mermaid
sequenceDiagram
  participant B as Browser
  participant N as Nitro auth mount
  participant BA as Better Auth core
  participant G as Google
  participant DB as Postgres
  B->>N: POST /api/auth/sign-in/social provider=google
  N->>BA: auth.handler(toWebRequest(event))
  BA-->>B: redirect URL to Google (state + PKCE)
  B->>G: consent
  G-->>B: redirect /api/auth/callback/google?code=...&state=...
  B->>N: GET callback
  N->>BA: auth.handler(toWebRequest(event))
  BA->>G: exchange code, read profile (sub, email, email_verified)
  BA->>DB: find account by provider + Google sub
  alt new user
    BA->>DB: user.create.before hook - allowlisted and verified?
    BA->>DB: insert user, account; user.create.after creates user_settings
  else returning user
    BA->>DB: reuse user and account
  end
  BA->>DB: session.create.before hook - stored email still allowlisted?
  alt rejected by either hook
    BA-->>B: redirect /login?error=not_invited
  else allowed
    BA->>DB: insert session
    BA-->>B: Set-Cookie session token, redirect /
  end
```

### 6.2 Lookup (search)

```mermaid
sequenceDiagram
  participant B as Browser
  participant H as Handler lookup
  participant UC as LookupUseCase
  participant M as MorphologyProvider
  participant L as LlmGateway
  participant DB as Postgres
  B->>H: POST /api/dictionary/lookup { q }
  H->>H: requireUser, Zod parse (q at most 300 chars)
  H->>DB: user settings: translation language (identity)
  H->>UC: lookupWord(userId, q, translationLanguage)
  UC->>UC: normalize (NFC, trim, collapse spaces, lowercase key); 1-100 code points or 400
  UC->>DB: active morph_lookups row + results + translations in the language
  alt analysis stored (warm)
    DB-->>UC: ranked analyses (word_forms + lexemes)
    opt translations missing in the language
      UC->>L: run feature short_translation (one call)
      Note over UC,L: refused or failed: analyses still returned with translationsUnavailable
    end
  else miss or invalidated (cold)
    UC->>L: run feature lookup at the form's revision (cache, single-flight, quota inside gateway)
    L-->>UC: validated analyses and short translations
    Note over UC,DB: projected by the dictionary module in its own transaction (P-1); no short_translation call in the same request (D-36)
  end
  UC-->>H: LookupWordResult (all analyses, translation or null)
  H-->>B: 200 JSON
```

Implemented in step 3.6 (`lookup-word.ts`, D-46). The `MorphologyProvider` port of section 10.1 is not a separate class in the MVP: the use case calls the llm module's `lookup` feature directly and projects its output; the port returns when a second provider exists (D-09). A search makes **at most one charged LLM call**: `lookup` for a cold form, or `short_translation` for a warm form whose translations are missing in the language. A search answered entirely from the stored dictionary never reaches the gateway, so it writes **no** `llm_usage` row (D-46 item 9; plan C-2): the ledger records gateway activity, and its cache-hit rate (section 16) covers only requests that reached the gateway.

In the MVP the LLM morphology provider asks for analyses **and** short translations in the same structured call (one round trip, lower latency). The result is split before storage: analyses go into language-independent tables (`lexemes`, `word_forms`, `morph_lookups`, `morph_lookup_results`), and translations go into `lexeme_translations` per language. That way a future dictionary-based provider can replace only the analysis half, and a user switching translation language only triggers the cheaper translation-only call.

### 6.3 Details

**Implemented in step 3.6** (`get-details.ts`, D-46).

1. The handler validates `{ lexemeId: uuid }`, reads the user's **current** translation language from settings, and calls `getDetails`.
2. The use case loads the lexeme (unknown id → 404).
3. The `LlmGateway` runs feature `details` with the details v2 prompt variant for the part of speech, keyed by the lexeme's **natural key** `(lemma_key, pos, discriminator)` plus language, prompt version, and model, so cache entries survive lexeme merges. It returns a cached result or performs a quota-checked call.
4. The validated value (meanings, examples, paradigm; D-40) is returned with its cache entry id (`detailsId`, the report target). A cached model refusal is returned as `status: 'no_details'`. **Nothing is written to `word_forms`** (plan P-5, C-8): no flow needs it yet, and the cached output keeps the forms, so `paradigmToWordForms` can project them later at no LLM cost.

Details never modify saved vocabulary items.

### 6.4 Save to vocabulary

**Implemented in step 4.3** (D-54, D-57; `server/core/modules/vocabulary/application/save-vocabulary.ts`). HTTP endpoint `POST /api/vocabulary` since step 4.6 (section 5).

```mermaid
sequenceDiagram
  participant H as Handler
  participant UC as saveVocabulary
  participant D as dictionary.getSaveSource
  participant R as review.cards
  participant DB as Postgres
  H->>UC: { lexemeId, wordFormId?, mode: lemma|form|both, translation, translationLanguage, sourceQuery? } + current settings language
  UC->>UC: length/blank checks; wordFormId required for form/both; language seen != settings -> 409 translation_language_changed
  UC->>D: lexeme, the picked form with every reading of its spelling, active translation (no LLM)
  D-->>UC: SaveSource (unknown lexeme or form of another lexeme -> 404)
  UC->>DB: BEGIN (READ COMMITTED, UnitOfWork)
  loop lemma item first, then form item
    UC->>DB: INSERT vocabulary_items ... ON CONFLICT DO NOTHING
    opt inserted
      UC->>R: create(tx): New card, due now
    end
    UC->>DB: read the item (new or existing) with its card
  end
  UC->>DB: COMMIT
  UC-->>H: items, each with created true/false
```

- The confirmed text is stored exactly as sent. `translation_source` is `generated` when it equals the active `lexeme_translations` row for the lexeme and language at save time, otherwise `edited` (a missing, changed, or invalidated row gives `edited`; R-33).
- A form item stands for the spelling: its `form_tags` hold every reading the dictionary has stored for the lexeme and `form_key`, whichever `wordFormId` was sent (AC-5). A form spelled like its lemma (`dom` as accusative) is saved as the lemma item only, since a second card would ask the same question.
- For "both", the lemma item and the form item each get their own snapshot and card. Every save inserts the lemma before the form, so parallel saves wait on the unique indexes in one order.
- `ON CONFLICT DO NOTHING` on the partial unique indexes makes double clicks and parallel tabs safe. Existing items are returned unchanged with `created: false`, including archived ones, which stay archived. A failure while creating a card rolls back the whole save.

**Managing items** (step 4.3, `manage-vocabulary.ts`). Every operation is scoped by the session user; another user's item is `404`.

- **List:** search (NFC, trimmed, at most 100 characters) matches the front text, lemma, and translation with `ILIKE`, with `%`, `_`, and `\` escaped. Filters: kind, part of speech, translation language, and archive state (`active` by default, `archived`, `all`). Sorts: `added` (newest first), `due` (the card's `due_at`, soonest first), `alphabetical` (`COLLATE "pl-x-icu"`). `limit` 1–100 (default 50) and `offset`; the result includes the total.
- **Detail:** the item with its card summary (state, due time, reps, lapses, last review, card version, suspended). Review history comes from review's public API (`getVocabularyItemDetail`, step 4.5).
- **Edit:** `expectedVersion` under the item row lock (`409 item_changed`). A changed translation is stored exactly and marked `edited`; the note can be set or cleared. A real change increments the item version; the card is never touched.
- **Archive / unarchive:** item row lock, then review's `suspend` / `resume` on the card. Only a state change writes: it increments the card version (AC-3) and leaves every FSRS field as it was. The item version is not changed, since it guards text edits and conversion only.
- **Delete:** deletes the item; its card and logs follow by cascade.
- Vocabulary reads `cards` only in `infrastructure/card-read-queries.ts` (select-only, D-57); ESLint blocks review's tables in every other vocabulary file.

### 6.5 Review answer

**Implemented in step 4.5** (D-55, D-57, D-62; `server/core/modules/review/application/{review-queue,answer-review}.ts`, `infrastructure/drizzle-review-store.ts`). HTTP endpoints `GET /api/review/queue` and `POST /api/review/answers` since step 4.6 (section 5). Review reads settings through identity's `getSettings` (injected in the container) and card content through the card-content port, which vocabulary implements (`createCardContentReader`).

```mermaid
sequenceDiagram
  participant H as Handler
  participant UC as answerReview
  participant S as Scheduler port (ts-fsrs)
  participant DB as Postgres
  H->>UC: { clientReviewId, cardId, expectedVersion, rating, durationMs? }
  UC->>UC: validate; read settings (retention, limit, zone)
  UC->>DB: BEGIN (READ COMMITTED); pg_advisory_xact_lock(REVW, hashtext(user_id))
  UC->>DB: review_logs by (user_id, client_review_id)
  alt recorded
    UC-->>UC: same card, version, rating: replay (replayed true); otherwise 409 review_id_reused
  else new
    UC->>DB: SELECT card WHERE id AND user_id FOR UPDATE (404 if none); now from Clock
    UC->>UC: 409 card_suspended, card_changed (version), card_not_due (due_at > now)
    opt state New
      UC->>DB: count logs with state_before = New since localDayStart(now, zone): 409 new_limit_reached at the limit
    end
    UC->>S: review(card, now, retention, rating)
    UC->>DB: UPDATE cards (... version + 1) ; INSERT review_logs (card_version = reviewed version)
  end
  UC->>DB: COMMIT
  UC->>DB: queue (plain reads after commit) + card content from vocabulary
  UC-->>H: { review, queue }
```

- `now` comes from the `Clock` port, so scheduling is deterministic in tests. Preview and answer call the same scheduler function, so an answer equals its preview while card version, retention, and UTC date are unchanged.
- The advisory lock serializes a user's answers, so identical parallel submissions see each other (the second is a replay), and two new cards cannot both take the last slot. `UNIQUE (user_id, client_review_id)` and `UNIQUE (card_id, card_version)` remain as database backstops. A hash collision of two user ids only makes them wait for each other.
- **Queue** (`getReviewQueue(userId, limit = 10)`, `limit` 0–50; `0` returns counts only): (1) due Learning and Relearning cards by due time, (2) due Review cards, oldest due first, (3) New cards in the order they were added, up to `min(new remaining, limit − due cards)`. Each card carries its version, state, due time, content from the item snapshot, and the outcome of each rating (`dueAt`, `state`) for the interval buttons. The response includes the server's `now`, the counts, and `nextDueAt` (earliest future due time of a Learning, Review, or Relearning card) for "All done for now". Suspended cards (archived items) never appear.
- **Counts** (D-62): `due` = Review cards with `due_at <= now`; `learning` = Learning and Relearning cards, due now or later; `newRemaining` = daily limit − today's introductions, never negative. All exclude suspended cards.
- **Time zones** (D-60): the queue needs the local day, so an unresolvable stored zone makes it `409 timezone_unsupported`, as it does for answers to New cards. Answers to due cards still work; their response then has `queue: null`.
- **History** (US-11): `listItemReviews(userId, itemId)`, newest first; vocabulary's `getVocabularyItemDetail` returns the item with it.

### 6.6 Re-translate a saved item into the current language

**Implemented in step 4.4** (D-56; `server/core/modules/vocabulary/application/convert-translation.ts`, dictionary `get-translation.ts`). HTTP endpoints since step 4.6 (section 5). The caller passes the current settings language.

1. **Preview** (`previewTranslation`, for `POST /api/vocabulary/:id/translation-preview`): loads the item (scoped by user, `404`); an item already in the current language is `409 already_in_language`. Dictionary `getOrFetchTranslation` returns the active `lexeme_translations` row, or makes one `short_translation` call through the gateway at the row's revision (cache, lookup quota, ledger), stores it with `saveTranslations`, and reads the row again, as a warm search does. Quota (`429`), unavailable (`503`), and failure (`502`) errors propagate; a model refusal is `502`. It returns `{ itemId, itemVersion, current: { text, language, source }, proposal: { text, language, revision }, requiresOverwriteConfirmation }` and never changes the item.
2. **Confirm** (`confirmTranslation`, for `PUT /api/vocabulary/:id/translation` with `{ expectedVersion, confirmOverwriteEdited, proposal }`): never calls the LLM and never touches the card. It finds the item (`404`), reads the dictionary row with the read-only `getTranslation`, then, in one transaction with the item row locked, checks in this order: `expectedVersion` (`409 item_changed`), proposal language equals the settings language (`409 translation_language_changed`), the row is active with the same revision **and** text (`409 proposal_changed`), and `confirmOverwriteEdited` for an `edited` item (`409 overwrite_confirmation_required`). Then it sets `translation`, `translation_language`, `translation_source = 'generated'`, and increments `version`.
   - **Consistency boundary (AC-2):** the dictionary row is read once, before the item transaction, and not re-read inside it. An invalidation between that read and the update is not detected (R-33).

---

## 7. Database design (initial)

Conventions:

- Table and column names are `snake_case`. Drizzle schema property names are `camelCase`.
- **IDs (D-28):** entity primary keys are `uuid DEFAULT uuidv7()`, generated by PostgreSQL 18 (time-ordered, index-friendly). This includes the Better Auth tables: Better Auth runs with `advanced.database.generateId: false`, so it inserts without an ID and reads back the database-generated one. All FKs to `"user".id` are `uuid`. Application code never generates entity IDs. Exceptions: tables with natural or composite keys (`allowed_emails`, `user_settings`, `lexeme_translations`, `morph_lookup_results`) and `review_logs.client_review_id`, which is an idempotency key generated by the client.
- All timestamps are `timestamptz` and stored in UTC. Local-day logic for reviews and stats uses the user's IANA `timezone`: `localDayStart` (`server/core/shared/local-day.ts`) computes the day start in Node with `Temporal`, and SQL only compares instants (D-59). LLM quotas use the UTC day (section 9.2).
- Enumerations are `text` columns with `CHECK` constraints rather than PostgreSQL enums, because adding values to a PostgreSQL enum in migrations is awkward and adding to a `CHECK` is not.
- Every user-owned table has `user_id` with `ON DELETE CASCADE` from `"user"`.
- Shared dictionary rows are never deleted through user actions. References from user data to dictionary rows use `ON DELETE RESTRICT`.
- Concurrent creation always uses `INSERT ... ON CONFLICT DO NOTHING` followed by a `SELECT` on the natural key. No select-then-insert.
- Migrations are generated by drizzle-kit into `drizzle/`, reviewed, and committed. Applied migrations are never edited. Constraints that Drizzle can't express (partial unique indexes, `IS NFC NORMALIZED` checks, composite FKs if unsupported) go into hand-written SQL migrations.

### 7.1 Authentication (generated by Better Auth CLI, owned by `auth`)

All four tables use `id uuid DEFAULT uuidv7()` and `timestamptz` columns. The CLI output is adjusted to these conventions before the first migration, and an integration test checks that Better Auth stores and reads back database-generated UUIDv7 IDs.

- `user` (id, name, email, email_verified, image, created_at, updated_at)
- `session` (id, user_id, token, expires_at, ip_address, user_agent, ...)
- `account` (id, user_id, provider_id, account_id = Google `sub`, tokens (encrypted), ...), plus `UNIQUE (provider_id, account_id)` (not in Better Auth's default schema)
- `verification` (OAuth state and similar short-lived records)

The schema lives in `server/core/db/schema/auth.ts`. Its field names match Better Auth's core schema, and it is owned by our migrations. It changes only when Better Auth config or plugins change. `tests/integration/auth-lifecycle.test.ts` runs sign-in, session, and sign-out through Better Auth against it, with database-generated UUIDv7 IDs.

### 7.2 Identity

```text
allowed_emails
  email            text PK        -- stored lowercased, CHECK (email = lower(email))
  note             text null
  created_at       timestamptz

user_settings
  user_id              uuid PK FK -> user.id
  ui_locale            text  default 'en'   CHECK in ('en')         -- widened when UI locales ship
  translation_language text  default 'ru'   CHECK in ('ru','en','uk')
  timezone             text  null           -- IANA name; null until the client reports the browser zone;
                                            -- treated as 'Europe/Warsaw' while null. New values must be
                                            -- named zones; older stored offsets are still honoured (D-60)
  daily_new_limit      int   default 20     CHECK 0..200
  desired_retention    numeric(3,2) default 0.90 CHECK 0.70..0.97
  created_at, updated_at
```

Per-user LLM limit overrides (`llm_daily_lookup_limit`, `llm_daily_details_limit`) were planned here for the LLM phase (D-34). They are **deferred** (plan P-7, D-49): no story or UI uses them, and the env defaults cover the operator's needs.

`user_settings` is created in Better Auth's `user.create.after` hook. Because that hook runs after the user insert, the settings repository also does a get-or-create on read, so a failed hook can't leave a user without settings.

### 7.3 Dictionary (shared across users, no `user_id`)

Dictionary knowledge is not personal, so it is stored once and reused by everyone. This is the main reason caching pays off with few users.

**Implemented in migration `0002_dictionary_llm`** (Phase 3 step 3.4; Drizzle schema `server/core/db/schema/dictionary.ts`). The listing below is the implemented shape. Every column of a unique constraint is `NOT NULL`, so NULL can never bypass uniqueness (in particular `discriminator` is `''`, never NULL); an integration test asserts this for all new tables.

#### Lexeme identity rules

A lexeme is identified by **`(lemma_key, pos, discriminator)`**:

- `lemma_key`: the lemma normalized by the single `normalize()` function (Unicode NFC, trimmed, single spaces, lowercase).
- `pos`: a fixed set: `noun, verb, adj, adv, pron, num, prep, conj, part, interj, phrase`.
- `discriminator`: derived **by code** from lexeme-level grammar, never written freely by the LLM:
  - nouns: grammatical gender (`m1`, `m2`, `m3`, `f`, `n`) or `pt` for plural-only nouns
  - verbs: aspect (`impf`, `pf`, `biasp`)
  - all other parts of speech: `''`

Consequences:

- Homonyms with the same lemma, part of speech, and paradigm (`zamek`: castle/lock/zipper) are **one lexeme with several meanings**. Meanings live in details and in the user's translation snapshot, not in lexeme identity. This avoids the unreliable task of having an LLM split senses consistently.
- Aspect partners (`robić`/`zrobić`) are separate lexemes, because their lemmas differ.
- Words that genuinely differ in grammar (different gender or aspect) get separate lexemes automatically.
- Known accepted limitations: case-only differences collapse (`Polak` "Pole" vs `polak` colloquial "Polish teacher"). The displayed `lemma` keeps the first-seen casing. If the LLM reports a different gender for the same noun on another call, a second lexeme can appear. Both cases are handled by the operator merge procedure (section 16), not by extra schema.

```text
lexemes
  id             uuid PK
  lemma          text            -- as displayed, e.g. 'pies', 'Kraków'
  lemma_key      text            -- CHECK: <> '', IS NFC NORMALIZED, = lower(), = btrim(), no double whitespace, <= 100 chars
  pos            text            -- CHECK in (...)
  discriminator  text NOT NULL DEFAULT ''   -- CHECK in ('', 'm1','m2','m3','f','n','pt','impf','pf','biasp')
  source         text            -- 'llm' | 'dictionary' | 'user'
  source_version text            -- prompt version or dictionary release
  created_at
  UNIQUE (lemma_key, pos, discriminator)
  CHECK ((pos = 'noun' AND discriminator IN ('m1','m2','m3','f','n','pt'))
      OR (pos = 'verb' AND discriminator IN ('impf','pf','biasp'))
      OR (pos NOT IN ('noun','verb') AND discriminator = ''))

word_forms
  id             uuid PK
  lexeme_id      uuid FK -> lexemes ON DELETE CASCADE
  form           text
  form_key       text            -- same CHECKs as lemma_key
  tags           jsonb           -- GrammaticalTags, validated by Zod on write and read; CHECK jsonb_typeof = 'object'
  tag_key        text            -- buildTagKey(tags) in the canonical convention (D-41), e.g. 'case=gen|number=sg'; '' = no tags;
                                 -- CHECK on the shape (known categories, '|' separated); order and values come from code
  source, source_version, created_at
  UNIQUE (lexeme_id, form_key, tag_key)
  UNIQUE (id, lexeme_id)         -- target of the composite FK from vocabulary_items
  INDEX (form_key)

morph_lookups                    -- "this input was fully analyzed by provider X, version Y"
  id               uuid PK
  form_key         text
  provider         text          -- 'llm' | 'polimorf' ...
  provider_version text
  is_polish        boolean
  suggestion       text null     -- e.g. 'żółw' for 'zolw'
  revision         int default 0 -- incremented on invalidation; part of the lookup cache input (plan R2-3)
  invalidated_at   timestamptz null  -- tombstone: the row is treated as missing until re-projected
  llm_cache_id     uuid null FK -> llm_cache ON DELETE SET NULL   -- source of the projection
  created_at, updated_at
  UNIQUE (form_key, provider, provider_version)   -- full, not partial: invalidation never creates a second row

morph_lookup_results             -- ranked analyses, with real FKs (no uuid[] arrays)
  morph_lookup_id  uuid FK -> morph_lookups ON DELETE CASCADE
  rank             smallint      -- 0 = most likely
  word_form_id     uuid FK -> word_forms ON DELETE CASCADE
  PRIMARY KEY (morph_lookup_id, rank)
  UNIQUE (morph_lookup_id, word_form_id)
  CHECK (rank BETWEEN 0 AND 15)
  INDEX (word_form_id)

lexeme_translations              -- shared short translations; never read by cards
  lexeme_id      uuid FK -> lexemes ON DELETE CASCADE
  language       text CHECK in ('ru','en','uk')
  short_translation text          -- CHECK length 1..300
  source, source_version
  revision       int default 0    -- incremented on invalidation (plan R2-3)
  invalidated_at timestamptz null -- tombstone
  llm_cache_id   uuid null FK -> llm_cache ON DELETE SET NULL
  created_at, updated_at
  PRIMARY KEY (lexeme_id, language)

content_reports
  id             uuid PK
  user_id        uuid FK
  target_type    text CHECK in ('lexeme','word_form','translation','details')
  target_id      text
  reason         text            -- max 500 chars
  status         text default 'open'  CHECK in ('open','resolved','dismissed')
  created_at
  user_id ON DELETE CASCADE
  UNIQUE (user_id, target_type, target_id) WHERE status = 'open'
  INDEX (status, created_at)
```

**Revision and invalidation lifecycle** (plan R2-3):

| Table | Uniqueness | Invalidation | History kept? | Replacement |
| --- | --- | --- | --- | --- |
| `llm_cache` | partial: `UNIQUE (cache_key) WHERE invalidated_at IS NULL` | set `invalidated_at` | **yes**: invalidated rows stay | a new active row with the same key can be inserted; at most one active row per key |
| `morph_lookups` | full `UNIQUE (form_key, provider, provider_version)` | tombstone on the same row: `invalidated_at`, `revision + 1` | no (old results are replaced; `revision` counts invalidations) | conditional `UPDATE … WHERE invalidated_at IS NOT NULL AND revision = $r` on the same row, then the results are replaced; wins once |
| `lexeme_translations` | `PRIMARY KEY (lexeme_id, language)` | tombstone on the same row: `invalidated_at`, `revision + 1` | no (the source `llm_cache` rows remain) | lookup projections insert only if absent (no revival); a fresh `short_translation` replaces the tombstone with `ON CONFLICT … DO UPDATE … WHERE invalidated_at IS NOT NULL AND revision = excluded.revision`; wins once |

The tag vocabulary in `tags` mirrors the categories of the NKJP/SGJP tagset (case, number, gender with masculine sub-genders, person, aspect, etc.) using readable names. The LLM output schema uses the same Zod enums, so a future dictionary provider maps onto the same structure. `normalize()` and the `tag_key` builder are each a single function with unit tests. An integration test verifies that PostgreSQL `lower()` and `IS NFC NORMALIZED` agree with `normalize()` for Polish letters (`ĄĆĘŁŃÓŚŹŻ`) under the database's collation.

### 7.4 Vocabulary

Implemented in migration `0003` (step 4.2, D-54, D-58; `server/core/db/schema/vocabulary.ts`).

```text
vocabulary_items
  id                     uuid PK
  user_id                uuid FK -> "user" ON DELETE CASCADE
  kind                   text CHECK in ('lemma','form')
  lexeme_id              uuid FK -> lexemes ON DELETE RESTRICT
  word_form_id           uuid null  -- form items: the reading the user picked
  front_text             text       -- what the card shows (lemma or form); 1..100
  lemma, pos, discriminator  text   -- snapshot of the lexeme identity (same pos/discriminator rule as lexemes)
  form_key               text null  -- form items: normalized spelling (same rule as other *_key columns)
  form_tags              jsonb null -- form items: every known reading, an array of 1..16 tag objects
  translation            text       -- snapshot; 1..300, not blank
  translation_language   text CHECK in ('ru','en','uk')
  translation_source     text CHECK in ('generated','edited')
  note                   text null (max 1000)
  source_query           text null  -- what the user originally typed (1..300)
  version                int default 1 -- optimistic-concurrency token for edits and conversion
  archived_at            timestamptz null
  created_at, updated_at
  UNIQUE (id, user_id)   -- target of the cards' composite key
  FOREIGN KEY (word_form_id, lexeme_id) REFERENCES word_forms (id, lexeme_id) ON DELETE RESTRICT
  CHECK lemma items have no word_form_id, form_key, form_tags; form items have all three
  UNIQUE (user_id, lexeme_id)           WHERE kind = 'lemma'
  UNIQUE (user_id, lexeme_id, form_key) WHERE kind = 'form'
  INDEX (user_id, created_at)
```

- One form item per user, lexeme, and spelling: `psa` (genitive and accusative of `pies`) is one item, whichever reading's `word_form_id` it carries (D-54).
- The composite FK (default `MATCH SIMPLE`, so it applies only when `word_form_id` is set) makes it impossible for a saved form to point at a form of a different lexeme.
- `RESTRICT` means shared dictionary cleanup or merges can never delete user data. They must repoint it first (section 16).
- The translation snapshot is the only source for the card's answer. Changing it requires a user action: an edit (`translation_source = 'edited'`), or a confirmed re-translation (section 6.6).

### 7.5 Review

Implemented in migration `0003` (step 4.2, D-52, D-53, D-55, D-58; `server/core/db/schema/review.ts`). The scheduling columns are exactly the stored card form `CardSchedule`, proven sufficient in step 4.1 and again through these columns in step 4.2 (R-29).

```text
cards
  id                 uuid PK
  user_id            uuid FK -> "user" ON DELETE CASCADE
  vocabulary_item_id uuid
  card_type          text default 'recognition'  CHECK in ('recognition')  -- 'production' later (OD-05)
  state              smallint   -- FSRS: 0 New, 1 Learning, 2 Review, 3 Relearning
  due_at             timestamptz
  stability          double precision  -- >= 0; 0 while new
  difficulty         double precision  -- >= 0; 0 while new
  reps, lapses       int >= 0
  learning_step      int >= 0
  last_review_at     timestamptz null  -- CHECK: null exactly while state = 0
  scheduler_version  text       -- the Scheduler's version string (D-52)
  version            int default 1  -- +1 per review and per archive/unarchive state change (D-55, AC-3)
  suspended_at       timestamptz null  -- set and cleared together with vocabulary_items.archived_at
  created_at, updated_at
  FOREIGN KEY (vocabulary_item_id, user_id) REFERENCES vocabulary_items (id, user_id) ON DELETE CASCADE
  UNIQUE (id, user_id)   -- target of the logs' composite key
  UNIQUE (vocabulary_item_id, card_type)
  INDEX (user_id, due_at) WHERE suspended_at IS NULL

review_logs                     -- append-only
  id                 uuid PK
  user_id            uuid FK -> "user" ON DELETE CASCADE
  card_id            uuid
  client_review_id   uuid       -- idempotency key generated by the client
  card_version       int        -- the card version the review was made on
  rating             smallint   -- 1 Again, 2 Hard, 3 Good, 4 Easy
  state_before       smallint   -- 0..3
  state_after        smallint   -- 1..3
  due_before, due_after                    timestamptz
  stability_before, stability_after        double precision
  difficulty_before, difficulty_after      double precision
  learning_step_before, learning_step_after int
  desired_retention  numeric(3,2)  -- 0.70..0.97, as used for this review
  reviewed_at        timestamptz
  duration_ms        int null
  scheduler_version  text
  FOREIGN KEY (card_id, user_id) REFERENCES cards (id, user_id) ON DELETE CASCADE
  UNIQUE (user_id, client_review_id)
  UNIQUE (card_id, card_version)   -- one review per card state, even from two tabs
  INDEX (user_id, reviewed_at)
  INDEX (card_id, reviewed_at)
```

- The composite keys tie every card and log to the owner of its parent; a mismatched `user_id` is rejected by the database (D-58).
- Deleting an item deletes its card and logs; deleting a user deletes all three. Neither touches the shared dictionary.

The review log keeps enough detail to (a) compute statistics, (b) run the FSRS optimizer later on real history, and (c) rebuild card state if the scheduler version changes. ts-fsrs v6 removed `elapsed_days` from cards and logs. Elapsed time is derived from `reviewed_at` timestamps, which this schema keeps. Editing or re-translating an item never resets its card.

### 7.6 LLM

**Implemented in migration `0002_dictionary_llm`** (Phase 3 step 3.4; Drizzle schema `server/core/db/schema/llm.ts`).

```text
llm_cache
  id               uuid PK
  cache_key        text           -- sha256(feature|promptVersion|model|targetLanguage|canonicalJSON(input)); CHECK 64 lowercase hex
  feature          text           -- CHECK in ('lookup','short_translation','details')
  prompt_version   text
  model            text
  target_language  text null
  input            jsonb          -- normalized request (no user data)
  output           jsonb          -- Zod-validated structured output, or a negative result
  is_negative      boolean default false  -- valid "no result" (not Polish, model refusal)
  created_at
  invalidated_at   timestamptz null  -- set by operator after reports
  UNIQUE (cache_key) WHERE invalidated_at IS NULL   -- partial: an invalidated entry can be regenerated

llm_usage
  id                  uuid PK
  user_id             uuid null FK -> user ON DELETE SET NULL   -- null for system jobs; usage history survives account deletion
  feature             text CHECK in ('lookup','short_translation','details')
  quota_bucket        text CHECK in ('lookup','details')
  model               text
  prompt_version      text
  cache_key           text null      -- not a FK: refused and failed attempts have no cache row
  status              text CHECK in ('reserved','succeeded','failed','cache_hit','deduplicated',
                                     'refused_quota','refused_budget','refused_disabled','abandoned')
  estimated_tokens    int            -- worst case at reservation; never changes
  estimated_cost_micro_usd bigint
  charged_tokens      int            -- what counts (plan P-3): starts at the estimate, overwritten at settlement
  charged_cost_micro_usd bigint
  input_tokens        int default 0  -- provider-reported; 0 if unknown
  cached_input_tokens int default 0
  output_tokens       int default 0  -- includes reasoning tokens
  latency_ms          int null
  error_code          text null
  created_at          timestamptz    -- accounting time, written from the Clock (no database default)
  finished_at         timestamptz null
  INDEX (user_id, created_at)
  INDEX (created_at)
  INDEX (created_at) WHERE status = 'reserved'
  CHECK all counts >= 0; cached_input_tokens <= input_tokens
  CHECK status IN ('reserved','abandoned') => charged_* = estimated_*
  CHECK status IN ('cache_hit','deduplicated','refused_quota','refused_budget','refused_disabled') => charged_* = 0
  CHECK (status = 'reserved') = (finished_at IS NULL); finished_at >= created_at
```

`llm_cache` has no `user_id`, on purpose: cached content is shared. `llm_usage` records who caused each request attempt.

### 7.7 Data volume expectations

With fewer than 20 users: tens of thousands of `word_forms` rows, a few thousand `vocabulary_items`, and up to hundreds of thousands of `review_logs` per year. A future dictionary import would add millions of `word_forms` rows (section 10.3), which PostgreSQL handles with the `form_key` index. No partitioning is planned.

---

## 8. Authentication and authorization

### 8.1 Library choice

**Better Auth (core library, 1.7.x)**, mounted directly into Nitro rather than through `@nuxtjs/better-auth`.

| Option | Pros | Cons |
| --- | --- | --- |
| **Better Auth core, mounted manually (chosen)** | Framework-agnostic (Fetch `Request` in, `Response` out), so the same instance mounts in Fastify later. Database-backed, revocable sessions. Official Drizzle adapter. Mature core (1.x, frequent security releases). | A small amount of glue to write: catch-all route, `requireUser`, client middleware, origin check for our own routes. |
| `@nuxtjs/better-auth` module | Ready-made `requireUserSession`, route rules, SSR session helpers. | Pre-1.0 (0.3.x), ties auth wiring to Nuxt, which works against backend extraction. |
| `nuxt-auth-utils` | Minimal, sealed-cookie sessions, no auth tables. | h3/Nuxt-specific; stateless sessions can't be listed or revoked server-side; users table and OAuth glue are hand-written. |

### 8.2 Mounting in Nitro

The documented Nuxt integration ([Better Auth Nuxt docs](https://better-auth.com/docs/integrations/nuxt)) is a catch-all route:

```ts
// server/api/auth/[...all].ts (illustrative)
export default defineEventHandler((event) => auth.handler(toWebRequest(event)))
```

- `toWebRequest(event)` converts the h3 event into a Fetch `Request`, including the body stream. **No Nitro middleware may read the request body before this handler**, or the body is gone. Our origin-check middleware inspects headers only and skips `/api/auth/*` entirely (risk R-16).
- The `auth` instance is created once per process by `createAuth({ db, config, identity })` in `server/core/auth/create-auth.ts` and exposed through the container. **Implemented (Phase 2).**

### 8.3 Configuration (implemented, `server/core/auth/create-auth.ts`)

| Option | Value | Why |
| --- | --- | --- |
| `basePath` / `baseURL` | `/api/auth`, origin of `BETTER_AUTH_URL` | `baseURL` is also the only trusted origin |
| `emailAndPassword` | disabled | Google only |
| `socialProviders.google` | client id/secret, `prompt: 'select_account'` | |
| `account.accountLinking.enabled` | `false` | 8.5 |
| `account.encryptOAuthTokens` | `true` | Google tokens are stored by Better Auth but never used by us; encrypted at rest |
| `session.cookieCache.enabled` | `false` | 8.6 |
| `advanced.database.generateId` | `false` | IDs from `uuidv7()` defaults (D-28) |
| `advanced.disableOriginCheck` | `false` (explicit) | Better Auth 1.7 **skips its origin/CSRF check when `NODE_ENV=test`** unless set. Explicit `false` makes tests exercise production behavior (D-32) |
| `databaseHooks` | allowlist checks + settings creation | 8.4 |
| `telemetry.enabled` | `false` | No third-party telemetry |

No plugins. All of this is covered by `tests/integration/auth-lifecycle.test.ts`, which drives the real Google OAuth flow through `auth.handler` with Google's token endpoint stubbed (`tests/support/fake-google.ts`; any other network call fails the test).

### 8.4 Allowlist enforcement

The allowlist is enforced at **two** points, because Better Auth's `user.create.before` hook only runs when a user is created:

| Hook | Runs when | Check | Purpose |
| --- | --- | --- | --- |
| `databaseHooks.user.create.before` | First sign-in (new user) | Lowercased email is in `allowed_emails` **and** `emailVerified` is true | Blocks uninvited sign-ups. Nothing is written if it throws. |
| `databaseHooks.session.create.before` | Every sign-in (new and returning) | The stored user's email is still in `allowed_emails` | Blocks returning users who were removed from the allowlist. |

- Hooks reject by throwing `APIError('FORBIDDEN', { code: 'NOT_INVITED' })`. Better Auth forwards the code to the `errorCallbackURL` passed by the client (`/login`), so the browser lands on `/login?error=NOT_INVITED` and the page shows "not invited". Any other error code shows a generic message. Unverified Google emails are rejected the same way.
- `allowed_emails` is seeded from `ALLOWED_EMAILS` at startup (insert-only, never deletes; counts are logged, never addresses). The table is the source of truth.
- **Removing a user** is an operator procedure (section 16): delete the `allowed_emails` row **and** delete that user's `session` rows. Without the second step, existing sessions stay valid until they expire (up to 7 days), because session validation does not re-check the allowlist on every request. That per-request check is a deliberate tradeoff: it would cost an extra query per request for an operation that happens almost never.

### 8.5 Returning users and account linking

- Better Auth finds returning users by provider account (`account.provider_id = 'google'`, `account.account_id = Google sub`), not by email. If a user's Google email changes, they still resolve to the same user. The allowlist check uses the email **stored on our user** (Better Auth does not overwrite it on sign-in), so access continues until the operator changes it. This edge case is accepted and documented.
- **Account linking is disabled** (`account.accountLinking.enabled: false`). Better Auth links implicitly by matching verified emails by default. With Google as the only provider there is nothing to link, and disabling it prevents a future provider from silently attaching to an existing account by email.

### 8.6 Sessions

- Database sessions. The cookie holds an opaque session token: `httpOnly`, `SameSite=Lax`, and `Secure` when `BETTER_AUTH_URL` is https (Better Auth defaults).
- Expiry: Better Auth defaults, `expiresIn` 7 days and `updateAge` 1 day (sliding: a session used after one day gets a new 7-day expiry).
- `session.cookieCache` stays **off**, so revocation and sign-out take effect on the next request. The cost is one indexed session lookup per authenticated API request, which is negligible at this scale.
- `requireUser(event)` (in `server/utils/`) calls `auth.api.getSession({ headers: event.headers, returnHeaders: true })`, throws 401 without a session, and returns `{ userId, name, email, image }`.
- **Cookie refresh:** when a server-side `auth.api.getSession` call slides the expiry, the new `Set-Cookie` only reaches the browser if it is forwarded. `requireUser` copies any `Set-Cookie` from Better Auth onto the h3 response.
- **Client session state:** the global route middleware (`app/middleware/auth.global.ts`) loads `GET /api/me` once into `useCurrentUser()` state, redirects signed-out users to `/login` and signed-in users away from it. The dashboard (`/`) is the landing page (D-18).
- **SSR:** during server rendering `useCurrentUser` calls `$fetch.raw('/api/me')` with the incoming `cookie` header and appends any refreshed `Set-Cookie` to the page response. GET requests are not subject to the origin check, so SSR never needs to fake an `Origin`. Browser-side mutations are same-origin `fetch` calls, which always carry `Origin`.
- **Sign-in and sign-out** use Better Auth's Vue client in the browser only (`app/composables/use-auth.ts`), so those requests reach `auth.handler` and its origin check.
- Buttons that start client-side actions (sign in, sign out, save) are disabled until the page has hydrated (`useHydrated`), so an early click is never silently lost.

### 8.7 Authorization

- Handlers pass `userId` into use cases. The core never reads cookies or headers.
- Repositories always include `user_id = $userId` in `WHERE` clauses for user-owned tables. Loading a resource that exists but belongs to someone else returns **404**, not 403, so resource existence isn't leaked.

### 8.8 CSRF and request hygiene

Better Auth's protections (origin validation against `trustedOrigins`, Fetch Metadata checks, OAuth `state` + PKCE, `SameSite=Lax` cookies) apply **only to requests that reach `auth.handler`**. Calls our own handlers make to `auth.api` bypass them ([Better Auth security reference](https://better-auth.com/docs/reference/security)). So:

- `server/middleware/origin-check.ts` applies to every `POST`/`PUT`/`PATCH`/`DELETE` under `/api/` except `/api/auth/*` (path normalized first, so `/api/auth/../settings` is checked). The decision logic is the framework-free `server/core/auth/request-guard.ts`. It:
  1. **requires** an `Origin` header and accepts it only if `(await auth.$context).isTrustedOrigin(origin)` is true (the same rule Better Auth uses); `null`, foreign, and look-alike origins are rejected
  2. rejects requests with `Sec-Fetch-Site: cross-site`
  3. requires `Content-Type: application/json` (a body-less `DELETE` has none and is allowed; a cross-site form can't send `DELETE`)
  4. reads headers only, never the body
- Rejections return `403` with `{ error: { code: 'forbidden' } }` and no detail.
- Request bodies are read through `readJsonBody` (16 KiB limit, invalid JSON → 400) and validated with Zod (`.strict()` objects, explicit max lengths).
- **Verified by tests:** unit tests for every rule; E2E API tests for missing/foreign/look-alike origins, cross-site Fetch Metadata, and form/multipart/text bodies (state unchanged after each rejection); Better Auth rejecting a foreign-origin sign-out (integration and E2E); browser flows (settings save, sign-out, the Google redirect) working through both checks; SSR-rendered pages with the session cookie.

### 8.9 Test-only session seeding (E2E)

AGENTS.md security rule 9, implemented with three independent layers (D-31):

1. **Build time:** the handler (`server/testing/e2e-session.ts`) lives outside Nitro's scanned directories. It is registered only by the `e2e` build environment in `nuxt.config.ts` (`nuxt build --envName e2e`), which writes to `.output-e2e/`. The production build (`.output/`) contains no trace of it; `tests/build/production-build.test.ts` scans the build output and confirms the route answers 404 even with both flags set.
2. **Runtime:** the handler answers 404 unless `NODE_ENV=test` and `E2E_AUTH_BYPASS=true`. `parseConfig` refuses to start the server if the flag is set under any other `NODE_ENV`, which the build test also checks.
3. **No impersonation:** the route accepts only an empty JSON body (anything else → 400) and always creates a **new** user with a random address under the reserved `.invalid` TLD, then a session for that user. It cannot produce a session for an existing user. It goes through Better Auth's internal adapter, so the same allowlist and settings hooks run as for a real sign-in, and it is subject to the origin check like any other mutation.

### 8.10 Rate limiting and proxies

Better Auth's built-in rate limiting uses its default: enabled in production (`NODE_ENV=production`) with in-memory storage, which is fine for a single instance, and off in development and tests. It keys on the client IP from `X-Forwarded-For` by default. Behind a reverse proxy, the deployment must either overwrite that header or configure Better Auth's trusted proxy / IP header settings, otherwise clients can spoof their IP. This is part of OD-04 (hosting).

---

## 9. LLM integration

### 9.1 Principles

- LLM calls happen **only** on the server, only through `LlmGateway`. Nothing else imports the `openai` SDK, and the llm module exports no constructor for a real provider, so the evaluation harness also goes through the gateway (D-50; the pre-gateway exception D-38 has ended).
- Every call has a **feature name**, a **versioned prompt**, a **Zod output schema**, a **model from config**, a **quota bucket**, and a **cache policy**.
- Output is validated by structured outputs **and** re-validated with Zod before storage. Invalid output is never cached.
- The provider is OpenAI for the MVP, behind a port, so another provider can be added without touching use cases.

### 9.2 Limits and budgets

Conservative defaults for fewer than 20 invited users, confirmed by the owner (D-27). All are configurable through env (see [README](../README.md#environment-variables)); per-user overrides are deferred (plan P-7, D-49). Changing the defaults needs owner approval (AGENTS.md section 6). Users see their own usage in Settings (`GET /api/llm/usage`, section 5), never the global budget.

| Limit | Default | Scope |
| --- | --- | --- |
| `LLM_ENABLED` | `true` | Global kill switch. `false` refuses all uncached LLM work immediately |
| `LLM_DAILY_LOOKUPS_PER_USER` | 30 | Uncached `lookup` + `short_translation` per user per UTC day |
| `LLM_DAILY_DETAILS_PER_USER` | 10 | Uncached `details` per user per UTC day |
| `LLM_DAILY_TOKENS_PER_USER` | 50,000 | Input + output tokens per user per UTC day |
| `LLM_DAILY_BUDGET_USD` | 1.00 | Estimated cost, all users, per UTC day |
| `LLM_MONTHLY_BUDGET_USD` | 10.00 | Estimated cost, all users, per UTC calendar month |

- Quota days are **UTC**, so changing your timezone can't reset a quota. The UI converts the reset time to local time.
- Cache hits and deduplicated requests never count.
- With all 20 users at their per-user limits, the worst case is roughly $1.8/day (see DECISIONS OD-03), so in practice the global daily budget is the binding cap.

**These budgets are soft, estimate-based application limits, not a provider-side spending cap.** The real spend can exceed them, because:

- costs are computed from a configured price table that can be out of date
- requests reserved before the limit was reached can still complete
- requests that time out or fail on our side may still be processed and billed by the provider
- output token counts include reasoning tokens, which are hard to predict
- a bug, a misconfiguration, or a leaked key bypasses application logic entirely

The actual hard cap must be configured at the provider: a dedicated OpenAI project and API key, project budget/alerts, and preferably prepaid credits with auto-recharge off. See DECISIONS OD-09 and the README.

#### 9.2.1 Cost accounting

`llm_usage` is the only ledger. There are no separate counters, so quotas, budgets, and operator reports all read the same rows.

- **Prices.** A price table in config gives micro-USD per 1M input, cached-input, and output tokens per model. Startup fails if a configured model has no entry. Costs are stored as integer micro-USD (`bigint`), rounded **up** per request.
- **Estimate at reservation.** `estimated_tokens = estimated input tokens (instructions + input length, rounded up) + max_output_tokens`. `estimated_cost_micro_usd` prices that as if all input were uncached. It is a deliberate upper bound.
- **Actual at settlement.** `cost = (input − cached_input) × input price + cached_input × cached price + output × output price`, from the provider's reported `usage`. Output includes reasoning tokens. When a retry happens inside one reservation (9.4), the attempts are summed.
- **Accounting time** is the reservation's `created_at`. A request that starts before 00:00 UTC and finishes after it counts on the day it was reserved.
- **What counts toward which limit:**

| Status | Request count (per-user bucket) | Tokens (per user) and cost (global) |
| --- | --- | --- |
| `reserved` (in flight) | 1 | estimate |
| `succeeded` | 1 | actual |
| `failed` | 1 | actual if the provider reported usage, else the estimate. `insufficient_quota` / auth errors: 0 |
| `abandoned` (stale reservation, marked by the operator) | 1 | estimate |
| `cache_hit`, `deduplicated`, `refused_quota`, `refused_budget`, `refused_disabled` | 0 | 0 |

  `charged_tokens` / `charged_cost_micro_usd` hold what counts (plan P-3): a reservation inserts them equal to the estimate, and settlement overwrites them (actual, the estimate, or 0 as in the table). Quota and budget queries therefore simply sum the `charged_*` columns. Database CHECKs enforce the table: `reserved` and `abandoned` rows are charged exactly the estimate, and the five uncounted statuses are charged 0. This logic lives in one repository query with integration tests, not in several places.
- **Windows.** Per-user limits and the global daily budget use `[today 00:00 UTC, tomorrow 00:00 UTC)`. The monthly budget uses the UTC calendar month. Rows with `user_id IS NULL` (system jobs) count toward global budgets only.
- **Overshoot.** Because in-flight requests are counted at their worst-case estimate, the limits are only exceeded when the actual cost is above the estimate (an outdated price table or a bad input-size estimate) or for the reasons listed above. The actual cost is always recorded, even when it is above the estimate.

### 9.3 Gateway algorithm (concurrency and failure handling)

**Implemented in Phase 3 step 3.5** (`server/core/modules/llm/application/gateway.ts`, store `infrastructure/drizzle-llm-store.ts`), following plan revision 2: the cache is read before the kill switch (N-5), single-flight is keyed per user (P-11), and one global advisory lock serializes reservations (P-2, D-44).

```mermaid
flowchart TD
  start[Request] --> cache{"Active cache entry?"}
  cache -->|yes| hit[Return cached value, log cache_hit]
  cache -->|no| enabled{"LLM_ENABLED?"}
  enabled -->|no| disabled[Log refused_disabled, 503]
  enabled -->|yes| sf{"Same user + key in flight?"}
  sf -->|yes| join[Await leader, log deduplicated or the leader's refusal, charged 0]
  sf -->|no| reg[Register leader promise synchronously]
  reg --> reserve["Reserve: one transaction, one global advisory lock"]
  reserve -->|refused| refuse[refused_quota 429 or refused_budget 503]
  reserve -->|ok, committed| call[Provider call: no transaction, no lock, no SDK retries]
  call -->|ok and valid| tx["One transaction: cache insert, usage succeeded"]
  call -->|error or rejected content| fail[Usage failed: actual, estimate, or 0]
  tx --> ret[Return the stored cache row]
```

`createLlmModule` exposes `lookup`, `shortTranslation`, and `details`, each of which runs `gateway.run`, plus the read-only `getUsageSummary` and `cacheEntryExists`. It is the only place a provider is constructed (the OpenAI adapter for `LLM_PROVIDER=openai`, otherwise the fake provider). `gateway.run` works like this:

1. **Cache key** = sha256 (hex) of the canonical JSON (`server/core/shared/canonical-json.ts`) of `{ feature, promptVersion, model, targetLanguage, input }`, where `input` is the prompt input (not the model payload), so cache-only fields such as revisions are part of the key (R2-1).
2. **Cache read** from `llm_cache` where `cache_key = $key AND invalidated_at IS NULL`. On a hit, validate the stored value with the feature's schema (a corrupt row is a 502, never served), log `cache_hit` (charged 0), and return. Cached content is served even when the kill switch is off.
3. **Kill switch.** If `LLM_ENABLED=false`, log `refused_disabled` and throw `LlmUnavailableError` (503).
4. **Single-flight** keyed by `(userId, cacheKey)` (P-11). The leader promise is registered **synchronously, before any `await`**. Followers inherit the leader's outcome and are always charged 0: success → `deduplicated`; quota or budget refusal → the same refusal status; failure → `deduplicated` with the leader's `error_code` and the same 502, with no automatic re-run. Different users never join: each reserves and calls, and the partial unique index keeps one cache row.
5. **Reservation** (D-44, plan P-2), in one short transaction with `isolationLevel: 'read committed'` set explicitly:
   1. `pg_advisory_xact_lock(LLM_LEDGER_LOCK)`: one global, transaction-scoped lock (two-int form; the namespace constant lives in `llm/infrastructure`).
   2. One aggregate query over the UTC month with `FILTER` clauses: the user's counted requests in the bucket today, the user's charged tokens today, and global charged cost today and this month (9.2.1).
   3. The pure `decideReservation` (`llm/domain/quota.ts`), in this order: request count, user tokens, daily budget, monthly budget. System jobs (`user_id IS NULL`) skip the user checks.
   4. Insert one row: `reserved` (charged = estimate) or `refused_quota` / `refused_budget` (charged 0). Commit, which releases the lock.
   - **Why this is safe:** every check-then-insert runs under the same database-wide lock, so no interleaving can exceed a limit, across processes too, and there is no lock ordering to get wrong. The critical section is one aggregate query and one insert. Integration tests run concurrent requests at the budget and quota boundaries, including on a pool whose sessions default to `REPEATABLE READ`.
   - **Isolation must be `READ COMMITTED`.** Each statement after the lock then sees every reservation committed by earlier lock holders. Under `REPEATABLE READ` the snapshot would predate the lock, and the check could miss a concurrent reservation.
   - **No transaction or lock is held during the provider call** (an integration test checks `pg_locks` and `pg_stat_activity` from inside the call).
6. **Provider call** through the `LlmProvider` port:
   - The OpenAI SDK is created with `maxRetries: 0`. The gateway makes no automatic retry either (the 429 retry is deferred, plan N-6).
   - Timeouts: 10 s for lookup and short translation, 30 s for details.
   - `max_output_tokens` per prompt.
7. **Validate** the parsed output with the Zod schema again, then run the prompt's `refine`. Content it rejects is a failure (`content_incomplete` or `refine_invalid`), charged at actual cost and never cached.
8. **Settle.** Success, in one transaction: `INSERT INTO llm_cache ... ON CONFLICT (cache_key) WHERE invalidated_at IS NULL DO NOTHING`, read back the active row for the key, and update the usage row to `succeeded` with the actual tokens, cost, and latency. Failure: one `UPDATE` to `failed` with the charge from 9.4 / D-45. Both updates only touch a row that is still `reserved` (or operator-`abandoned`), so settlement is idempotent and can never charge twice. If settlement fails, the usage row stays `reserved` at its estimate until an operator marks it `abandoned`, which changes nothing in the accounting. That's conservative: the provider has probably billed it.
   - Dictionary projections (lexemes, word forms, lookup results, translations) are **not** written in this transaction: the dictionary module writes them in its own transaction from the stored output (plan P-1, step 3.6). A failed projection rebuilds itself from the cache on the next request.
9. **Return the stored cache row**, not the in-memory result. If another process won the insert race, every caller still sees the same answer.

### 9.4 Failure rules

The gateway makes **no automatic retry** of any kind (the planned single 429 retry is deferred, plan N-6, D-49; the SDK runs with `maxRetries: 0`). Charges follow D-45.

| Situation | Retry? | Usage status and cost | Cached? |
| --- | --- | --- | --- |
| HTTP 429 rate limit (not `insufficient_quota`), bad request | No | `failed`, cost 0 (not processed) | No |
| Network error (may or may not have reached the provider) | No | `failed`, cost = estimate | No |
| Timeout on our side | **No**. The provider may still process and bill it | `failed`, cost = estimate | No |
| HTTP 5xx | No | `failed`, cost = reported usage or estimate | No |
| `insufficient_quota` / auth errors | No; logged as an operator alert | `failed`, cost 0 | No |
| Output fails Zod validation | No | `failed`, actual cost if usage was reported, else estimate | No |
| Output well-formed but **incomplete** (refine category `incomplete`, e.g. a details meaning with fewer than 2 examples, D-40) | No; the user may retry (a typed, retryable error, not a quota message) | `failed`, actual cost (billed) | No |
| Valid "no result" (`isPolish: false`, no analyses) or a model refusal | n/a | `succeeded`, actual cost | Yes, `is_negative = true` (a refusal as `{ refusal: true }`); the operator can invalidate it |
| Settlement transaction fails | No | stays `reserved` at the estimate; the operator may mark it `abandoned` (bookkeeping only, section 16) | No |
| Client disconnects mid-request | n/a | The server finishes the call, caches the result, and records usage. It does not abort, because the cost is already incurred | Yes, if successful |
| Process crash | n/a | stays `reserved` at the estimate; the operator may mark it `abandoned` | No |

There is no automatic stale-reservation sweep (plan P-3, C-4, N-6): marking `abandoned` changes no accounting, so it is a per-row operator action in `docs/operations.sql`.

Failed requests count toward the user's request quota (they consumed provider capacity), which also stops tight client retry loops.

**Multiple instances** (not planned, assumption A-02): single-flight is per process, so two instances may make the same provider call. That is harmless, because the partial unique index picks one cache row and both callers return it. Advisory locks are database-wide, so quota and budget checks stay correct across instances.

### 9.5 OpenAI adapter

- Uses the official `openai` SDK (7.56.0) and the **Responses API**: `client.responses.create({ model, instructions, input, text: { format: zodTextFormat(schema, name) }, max_output_tokens, store: false })` with `maxRetries: 0` and a per-prompt timeout, then validates the output itself, reads refusals, `status: 'incomplete'`, and `response.usage` (D-37: `responses.parse` throws on invalid output and would lose the usage of a billed call). Implemented in `llm/infrastructure/openai-provider.ts`, the only file that imports `openai`.
- Structured Outputs constraints shape the Zod schemas: the root must be an object, every property is required (use `.nullable()` for absent values), and transforms/refinements are not used inside model-facing schemas.
- Model IDs come from config (`OPENAI_MODEL_FAST` for lookup and short translation, `OPENAI_MODEL_DETAIL` for details). They are not hard-coded, because the lineup and prices change. Selected models (D-42): `gpt-6-luna` (fast) and `gpt-6.1-terra` (detail).
- Cost = `usage` tokens × a price table in config (micro-USD per million input, cached input, and output tokens, per model). Startup fails if a configured model has no price entry.

### 9.6 Prompts

- Prompts live in `server/core/modules/llm/prompts/<feature>.v<N>.ts`, each a `PromptDefinition` (`llm/domain/prompt.ts`): `{ feature, version, modelTier, quotaBucket, instructions, schema, schemaName, maxOutputTokens, timeoutMs, toModelInput, refine }`.
- **Changing prompt text, schema, limits, or refine logic requires bumping the version.** The version is part of the cache key, so old entries are bypassed. `prompts/frozen-versions.test.ts` fingerprints each version so an unversioned change fails CI (D-43).
- User input is passed as a delimited JSON value, never concatenated into the instructions. The instructions tell the model to treat it as a word or phrase to analyze, never as instructions.
- Output schemas (illustrative):
  - `lookup` (frozen `lookup-1-draft.2`, D-43): `{ isPolish, suggestion: string|null, analyses: [{ lemma, pos, gender: NounGender|null, aspect: VerbAspect|null, form, tags: {verbForm|null, case|null, number|null, gender|null, person|null, tense|null, mood|null, degree|null}, confidence: 'high'|'medium'|'low', shortTranslation }] }`. The code derives `discriminator` from `gender` / `aspect` (section 7.3) and `isLemma` from `form key = lemma key`, rejects analyses where a noun has no gender or a verb has no aspect, and canonicalizes tags (D-41). `confidence` is still requested by the frozen prompt but ignored downstream (D-48).
  - `short_translation`: `{ items: [{ index, shortTranslation }] }`, where `index` points into the request's lexeme list; refine checks the indices are complete and unique
  - `details` (v2, D-40): one prompt variant per part of speech, selected by `detailsPromptFor(pos)`, each with its own version (`details-2-<variant>-…`), so the cache key `(lexeme, language, version, model)` cannot collide across variants. Model-facing: `{ meanings: [{ translation, examples: [{ pl, translation }], explanation|null, register|null }], <paradigm slots>, aspectPartner (verbs), notes|null }`, where the slots are fixed tables (noun: `sg`/`pl` × 7 cases + `pluralAgreement` for plural-only nouns; adjective: masculine singular with animate/inanimate accusative, feminine, neuter, virile and non-virile plural, comparative/superlative base forms; verb: present/simple future, 13-cell past, imperative; other parts of speech: a tagged form list). `refine` returns the normalized value `Details` (`shared/contracts/details.ts`, paradigm in `shared/contracts/paradigm.ts`) that is cached and returned to the client. Grammatical tags for `word_forms` are derived by `paradigmToWordForms` (`shared/dictionary/paradigm.ts`) in the canonical convention (D-41); verb conditionals are derived from the past tense. v1 (`details.v1.ts`, flat tagged form list) is kept until v2 passes evaluation. **Known limitation (R-26):** one canonical form per cell for the whole lexeme, so sense-dependent variants (`zamek`: `zamku` castle / `zamka` lock) are not represented; cells are arrays so variants can be added later without changing the shape

### 9.7 Rendering and safety

- LLM output is rendered as **text** through Vue interpolation. `v-html` is never used for LLM-derived content.
- Generated content is labeled "AI-generated" in the UI.
- Input limits: the lookup query is at most 100 characters, report text at most 500. Requests over the limit are rejected before any LLM work.
- No user identifiers or personal data are sent to OpenAI. Only the normalized word or phrase and the target language are sent.

---

## 10. Morphology

### 10.1 Port

```ts
// server/core/modules/dictionary/application/morphology-provider.ts (illustrative)
interface MorphAnalysis {
  lexeme: { lemma: string; pos: PartOfSpeech; gender: NounGender | null; aspect: VerbAspect | null }
  form: string
  tags: GrammaticalTags      // shared Zod-derived type, NKJP-aligned categories
  isLemma: boolean
  confidence: 'high' | 'medium' | 'low'
}

interface MorphologyProvider {
  readonly id: string        // 'llm' | 'polimorf'
  readonly version: string   // prompt version or dictionary release
  analyze(input: NormalizedInput, ctx: { userId: string }): Promise<Result<{
    isPolish: boolean
    suggestion: string | null
    analyses: MorphAnalysis[]  // all plausible analyses, most likely first; may be empty
  }, MorphologyError>>
}
```

The use case never assumes a single analysis. The UI always receives the full ranked list, and the user chooses the analysis and what to save (lemma, form, or both). Turning an analysis into rows is done by one dictionary-module function that applies the identity rules from section 7.3, whichever provider produced it.

### 10.2 MVP: LLM morphology

- Implemented without a separate provider class (step 3.6): `lookupWord` calls the llm module's `lookup` feature through `LlmGateway` and projects the output itself (`dictionary/domain/projection.ts`). The same call returns short translations, which are stored separately (section 6.2). The `MorphologyProvider` port and `MORPHOLOGY_PROVIDER` setting arrive with a second provider (10.3, D-09).
- Results are persisted to `lexemes`, `word_forms`, `morph_lookups` (provider `llm`, provider version = the lookup prompt version), and `morph_lookup_results`, with `source = 'llm'` and `source_version = <prompt version>`.
- Known weaknesses: possible invented forms or wrong tags, inconsistent gender or aspect across calls (which can create duplicate lexemes), and nondeterminism. Mitigations: prompt rules (aspect partners are separate lexemes, participles map to the verb lemma, etc.), code-level validation of gender and aspect, the "AI-generated" label on every result, reports, the operator merge procedure, and a version bump on prompt changes.
- **Model confidence is not shown (D-48, 2026-11-21).** The original design listed "`confidence` shown in the UI" as a mitigation, and the `lookup` prompt still asks the model for it (frozen prompt, D-43). It is not stored in the projections, not returned by the API, and not shown: the product does not require it, and a model's self-reported confidence is not a calibrated probability, so showing it would suggest more precision than it has. The `confidence` field in the port sketch in 10.1 is therefore not implemented.

### 10.3 Future: `DictionaryMorphologyProvider` (PoliMorf / SGJP)

Not part of the MVP. Documented so the MVP schema and port don't block it.

- **Data source options:**
  - **PoliMorf**: merges SGJP with Morfologik/sjp.pl data. Broad coverage, distributed under the **2-clause BSD licence**.
  - **SGJP data via Morfeusz 2**: high-quality, individually curated lexemes. Morfeusz 2 and its SGJP/Polimorf dictionaries are distributed under 2-clause BSD (copyright: IPI PAN and the SGJP authors).
  - The only Node binding for Morfeusz 2 is an old community package supporting macOS/Linux x64 only. A **one-time import into PostgreSQL** of a form → lemma + tag dump is preferred over a native runtime dependency.
- **Licensing obligations:** keep the BSD copyright notice and licence text in `THIRD_PARTY_NOTICES` and on an "About / data sources" page. Cite as requested by the authors (Kieraś & Woliński, 2017, for Morfeusz 2). Verify the exact licence of the specific release before importing.
- **Import considerations:**
  - Several million form rows. Import with `COPY` into a staging table, then upsert into `lexemes` / `word_forms` on the **same natural keys** used for LLM rows (`(lemma_key, pos, discriminator)` and `(lexeme_id, form_key, tag_key)`). Dictionary and LLM data then merge instead of duplicating. On a match, the existing row is kept (so user references stay valid) and its `source` becomes `dictionary`.
  - SGJP homonym numbering is collapsed onto our identity key. Homonyms that differ only in meaning stay one lexeme, consistent with section 7.3.
  - Map positional tags (e.g. `subst:sg:gen:m2`) to the readable `tags` JSON and the discriminator through a tested mapping table.
  - Run as a CLI script (`pnpm dict:import`), not at app startup. The import is optional for local development.
  - Database size: expect hundreds of MB to low GB including indexes, which is acceptable for a single Postgres.
- **Ambiguity handling:** dictionary lookup often returns several analyses (`mam` → `mieć` / `mama`). Rank them by a frequency list if available, otherwise by POS heuristics, and return all of them. The UI already supports choosing.
- **Combining with LLM (target design):**
  1. Dictionary provider first. If it returns analyses, use them (`confidence: 'high'`).
  2. If there are no analyses (neologisms, typos, multi-word expressions, proper names), fall back to `LlmMorphologyProvider`.
  3. Short translations and details stay LLM-based in both cases.
  This is implemented as a `CompositeMorphologyProvider` and selected in the container via `MORPHOLOGY_PROVIDER=llm|dictionary|composite`.

---

## 11. Backend extraction path (future Fastify or similar)

Extraction is not planned for the MVP, but the design keeps it cheap:

| Piece | Today (Nitro) | After extraction |
| --- | --- | --- |
| Use cases, domain, repositories | `server/core/**` | Moved unchanged into `packages/core` |
| Composition root | `server/core/container.ts` | Same, called from Fastify bootstrap |
| HTTP handlers | `server/api/**` (h3) | Rewritten as Fastify routes. Each one is a short adapter: parse, call use case, map errors |
| Auth | `auth.handler(toWebRequest(event))` | Same Better Auth instance mounted via Fastify's Fetch adapter |
| Origin check, `requireUser` | Nitro middleware and util | Fastify hooks using the same `isTrustedOrigin` and `getSession` calls |
| Contracts | `shared/contracts` | Shared package used by Nuxt client and Fastify |
| Nuxt | Serves UI + API | Serves UI only (SSR) and proxies or calls the API |

The coming Nitro v3 / h3 v2 upgrade affects the same thin layer (handlers, `toWebRequest`, middleware) and nothing in `server/core`.

---

## 12. Things deliberately not used

| Not used | Why | When to reconsider |
| --- | --- | --- |
| Redis | Sessions, cache, quotas, and locks fit in Postgres at this scale. One less service to run. | Multiple app instances with hot rate-limit counters, or cache read latency becoming a measured problem. |
| Message queue / workers | All LLM calls are request-scoped and short. No background jobs in the MVP (stale reservations are marked by the operator, section 16). | Bulk dictionary enrichment, scheduled FSRS optimization, email. A Postgres-backed job table would come first. |
| Separate API server | Doubles deployables and auth wiring with no MVP benefit. | Native mobile clients, independent scaling, or a team split. |
| Microservices | No independent scaling or team boundaries to justify them. | Not expected. |
| Client state library (Pinia) | Nuxt `useState` + composables + `useFetch` cover the needs. | Complex offline review state (PWA). |
| Full i18n library | Only English ships. UI strings are kept in `app/locales/en.ts` so `@nuxtjs/i18n` can be added later. | When a second UI locale is approved. |

---

## 13. Testing architecture

| Layer | Tool | Scope | External systems |
| --- | --- | --- | --- |
| Domain and use cases | Vitest | Pure logic, `normalize()`, `tag_key` builder, discriminator derivation, use cases with in-memory fakes, scheduler wrapper with a fixed `Clock`, queue ordering | None |
| Repositories and gateway | Vitest (integration project) | Drizzle repositories, migrations, all constraints (composite FK, partial unique indexes, CHECKs), quota transactions, cache races | Docker Postgres (separate `*_test` database, migrated before the run, truncated between tests) |
| Auth | Vitest (integration) | Allowlist hooks, session revocation, origin check | Docker Postgres; Better Auth driven through `auth.handler` and `auth.api` with a stubbed Google provider/profile |
| HTTP handlers | Playwright `request` against the e2e build (`tests/e2e/api.spec.ts`, `dictionary-api.spec.ts`, `vocabulary-review-api.spec.ts`) | Auth required, validation errors, 404-not-403, origin check, contract shapes | Docker Postgres, fake LLM |
| End-to-end | Playwright | Critical flows on desktop and a mobile viewport, plus 360 px checks: settings, search, details, reports, usage, quota message, save, managing items, re-translation, review, and the dashboard | Docker Postgres, fake LLM, test-only session seeding |
| Operator SQL | Vitest (integration) | Every block of `docs/operations.sql` is executed (`tests/integration/operations-sql.test.ts`) | Docker Postgres |

Required scenario tests (also listed in [AGENTS.md](../AGENTS.md) section 5):

- **Auth:** unlisted new user is rejected with no user row created; a returning user removed from the allowlist is rejected at session creation; sign-out revokes the session; a deleted session returns 401; a cross-origin `POST` returns 403; a mutating request with no `Origin` returns 403.
- **LLM gateway** (implemented, `tests/integration/llm-gateway.test.ts`):
  - N parallel identical requests from one user cause exactly one provider call and one cache row (per-user single-flight, P-11)
  - parallel requests from one user at the quota boundary never exceed the limit
  - parallel requests from different users at the global budget boundary never exceed the budget
  - reservations stay correct under a `REPEATABLE READ` session default, and no lock or transaction is held during the provider call (one global lock, D-44, replaces the per-user lock test of D-29)
  - the counting rules of 9.2.1 per status, and the UTC day/month boundaries
  - a timeout is recorded with estimated cost and is not cached
  - a stale `reserved` row can be marked `abandoned` by the operator without changing its charge, and a late settlement still wins (`operations-sql.test.ts`)
  - an invalidated cache entry can be regenerated
  - schema-invalid output is not cached
- **Dictionary** (implemented, `tests/integration/dictionary.test.ts`): plan R2-1 scenarios, concurrent adoption (I1, I2), at most one charged call per search (D-36), a double submission by one user makes one charged call, stale in-flight results never overwrite newer revisions (R2-3).
- **Data integrity:**
  - saving a form whose `word_form_id` belongs to another lexeme fails at the database
  - concurrent identical saves create one item
  - concurrent identical review submissions create one log
  - re-translation over an edited translation without confirmation returns 409

Other rules:

- **Fake LLM**: `LLM_PROVIDER=fake` (the default; refused in production) selects the fake provider (`llm/infrastructure/fake-provider.ts`), which serves the reviewed fixtures for their exact requests and schema-valid `[fake] …` placeholders for anything else, under `fake:<model>` ids. Delays, timeouts, invalid output, and provider errors are simulated by stub providers passed to `createLlmModule` in tests. Tests and CI never call OpenAI.
- **Destructive test setup** (`TRUNCATE` in `tests/support/reset-database.ts`, the E2E global setup, and the live evaluation's reset) first checks the configured URL (an approved host, a `*_test` name, different from `DATABASE_URL`) **and** the live connection (`SELECT current_database()` must be that `*_test` database); a connection to any other database is refused before anything runs (`tests/integration/test-database-guard.test.ts`). Approved hosts are loopback (`localhost`, `127.0.0.1`, `[::1]`) plus hosts named exactly in `TEST_DATABASE_ALLOWED_HOSTS` (e.g. a CI service container), with no wildcards (D-50).
- **LLM evaluation** (`tests/eval/`, D-50): every call goes through `createLlmModule` → `LlmGateway` as a system job (`user_id NULL`), so it is reserved, budget-checked (the stage cap is the run's global budget), settled, and recorded in `llm_usage`. The llm module exports no constructor for a real provider. Offline tests use the real gateway with a stub or fake provider and an in-memory ledger; paid stages require `LLM_EVAL_LIVE=<stage>`, run on the reset `*_test` database, and are owner-run only.
- **E2E never reaches a paid provider (D-47)**: `playwright.config.ts` loads the developer's `.env`, and Playwright starts the web server with `{ ...process.env, ...webServer.env }`. The web server env is therefore built by `tests/support/e2e-server-env.ts`: it pins `LLM_PROVIDER=fake` and the D-27 limits and removes every `OPENAI_*` variable. Config load fails (`assertSafeE2eServerEnv`) unless the effective server env passes the check. Second layer: the server refuses to start when `E2E_AUTH_BYPASS=true` with a provider other than `fake` or with `OPENAI_API_KEY` set (`config.ts`). Regression test: `tests/support/e2e-server-env.test.ts` (synthetic keys only). E2E global setup truncates the LLM, dictionary, and vocabulary/review tables of the `_test` database before each run, without `CASCADE`, so an unlisted new table fails loudly (D-58). **Detection layer (D-61):** E2E global setup checks `llm_usage` for any model without the `fake:` prefix *before* that reset, and a global teardown checks again after every run, also when tests failed; either fails the run and names the models. Both connect only through the guarded test database. Some integration tests seed real model names on purpose, so the integration project's global teardown empties the test database at the end of every run.
- **Auth in E2E**: Google OAuth can't be automated reliably. In `NODE_ENV=test` with `E2E_AUTH_BYPASS=true` (both required, and refused in production builds by a startup check), a test-only route creates a user + session directly through Better Auth's internal adapter and sets the cookie. The real OAuth flow is checked manually before releases.
- **Time**: the `Clock` port is injected everywhere scheduling or quotas depend on time.

---

## 14. Configuration

All configuration comes from environment variables, parsed once at startup by `server/core/config.ts` with Zod from `process.env` (D-24). A Nitro plugin builds the container at startup, so invalid config fails fast with a message that names the variables but never prints their values. Nuxt `runtimeConfig` is not used for app config; nothing secret is ever put in `runtimeConfig.public`. `nuxt dev` loads `.env` automatically; a production server gets its variables from the environment. Variables are added to the schema with the feature that needs them. The full variable list is in [../README.md](../README.md#environment-variables).

## 15. Observability (MVP level)

- Planned: structured JSON logs from the server (request id, user id hash, route, status, latency); deferred (plan R2-6). Today the server logs error names and codes only, never messages, tokens, cookies, emails, or LLM inputs and outputs.
- `llm_usage` is the source of truth for LLM cost and gateway cache-hit reporting (queries in `docs/operations.sql`). `insufficient_quota` and auth errors from the provider are logged at error level as operator alerts.
- No external APM in the MVP.

## 16. Operator procedures (MVP, SQL-based)

Implemented as reviewed, parameterized SQL in `docs/operations.sql` (psql variables, never pasted values). Each block is labelled `[READ ONLY]` or `[MUTATES]`; every mutation is one transaction, scoped by its parameters, and returns the rows it changed. Every block is executed by `tests/integration/operations-sql.test.ts` against the `*_test` database.

| Procedure | Blocks | Steps |
| --- | --- | --- |
| Invite a user | `invite-user` | Insert the lowercased email into `allowed_emails` (or add it to `ALLOWED_EMAILS` and restart). |
| Remove a user's access | `remove-access`, `list-sessions` | Delete from `allowed_emails`, **then** delete the user's rows from `session`. Their data stays until account deletion. |
| Delete an account | `delete-account` | Delete the `user` row. Cascades remove sessions, accounts, settings, reports, and saved vocabulary with its cards and review logs; the shared dictionary stays. `llm_usage.user_id` is set to null. |
| Find reported content | `open-reports`, `close-report` | List open reports with their targets; after handling, close one by id (`resolved` or `dismissed`). |
| Invalidate a bad analysis | `inspect-analysis`, `invalidate-analysis` | Tombstone + revision increment on the form's active `morph_lookups` rows (plan R2-3, C-3). The next search regenerates under the new revision; old cached outputs can't return. Only active rows are touched, so a repeat changes nothing. |
| Invalidate a bad translation | `inspect-translations`, `invalidate-translation` | Tombstone + revision increment on one `(lexeme, language)` row. Only a refill generated for the new revision can replace it; cached lookup outputs can't revive it. |
| Invalidate bad details | `invalidate-details` | Set `llm_cache.invalidated_at` on one active details entry (the report's target id); the next request regenerates it. |
| Check spend and cache use | `spend-by-day`, `spend-by-user-day`, `spend-by-model`, `cache-hit-rate` | Sum `charged_cost_micro_usd` over a UTC date range (reserved and abandoned rows are already charged at their estimate); compare with the provider dashboard. The cache-hit rate covers requests that reached the gateway; searches answered from the stored dictionary are not in the ledger (D-46). |
| Stale reservations | `stale-reservations`, `abandon-reservation` | List `reserved` rows older than a threshold (never under 10 minutes); mark one, by id, `abandoned`. Accounting is unchanged and a late settlement still wins. |
| Merge duplicate lexemes | not scripted yet | Choose the surviving lexeme. Repoint `word_forms` (merging rows that would collide on `(lexeme_id, form_key, tag_key)`), then `vocabulary_items` (if a user has both, keep the older item and its card, and move the other item's review logs onto that card only after review). Then `lexeme_translations` (keep the survivor's) and `morph_lookup_results`. Delete the duplicate lexeme last; `RESTRICT` prevents deleting anything still referenced. |

Invalidation never cancels or rewrites in-flight requests: a request generated for the old revision is discarded as stale (a retryable error for that user, D-46), and saved vocabulary is never affected (snapshots).
