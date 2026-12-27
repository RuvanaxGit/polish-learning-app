# AGENTS.md

Instructions for AI coding agents and human contributors working in this repository. Read this file before making changes.

Source-of-truth documents:

- Product scope: [docs/PRD.md](docs/PRD.md)
- Architecture, module boundaries, schema: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Decisions, open questions, risks: [docs/DECISIONS.md](docs/DECISIONS.md)
- Local setup: [README.md](README.md)

If a request conflicts with these documents, stop and ask. Don't silently diverge.

---

## 1. Project status

The project is in the **implementation phase** (approved by the owner on 2026-11-09). Work is delivered in phases; implement only what the current, owner-approved phase asks for.

- **Phase 1 — Project foundation: done.** Nuxt skeleton, Docker Compose PostgreSQL, Drizzle tooling, config, composition root, `GET /api/health`, lint/typecheck/test infrastructure.
- **Phase 2 — Authentication, settings, app shell: done.** Better Auth (Google + allowlist), identity module, `/api/me`, `/api/settings`, CSRF middleware, login/dashboard/settings screens.
- **Phase 3 — Dictionary & LLM integration: done (all steps 3.0–3.10, accepted by the owner).** Steps 3.0–3.1 are done: the evaluation kit (draft prompts, accounting, provider port + OpenAI adapter, price table, `tests/eval/` harness). Step 3.2 (live evaluation) is done: lookup `gpt-6-luna`, details `gpt-6.1-terra` (D-42), details v2 (D-40), canonical tags incl. the lookup migration (D-41), frozen prompt baseline with version-hash tests and fake-provider fixtures (D-43). Step 3.3 (shared: Clock, canonical JSON, LLM errors + 429/503/502 mapping, optional `resetsAt`) is done. Step 3.4 (migration `0002_dictionary_llm`) is done. Step 3.5 (LLM gateway: config, fake provider, cache and ledger store, reservations under one global lock (D-44), per-user single-flight, settlement) is done. Step 3.6 (dictionary module: `lookupWord`, `getDetails`, `reportContent`, adoption and revision-aware invalidation, D-46) is done. Step 3.7 (contracts + `POST /api/dictionary/lookup|details|reports`, `GET /api/llm/usage`, E2E provider invariant, D-47) is done. Step 3.8 (frontend: `/search`, `/dictionary/[lexemeId]`, report dialog, usage card in settings, Search nav entry; no model confidence, D-48) is done. Step 3.9 (docs reconciliation, `docs/operations.sql` for invalidation, spend, cache-hit rate, and stale reservations with every block integration-tested; D-49) is done. Step 3.10 (evaluation harness through the gateway as a system job, D-38 exception closed, no exported real-provider constructor, test database host allowlist, stale-reservation race verified; D-50) is done. Known limitations and deferred work: DECISIONS D-49, D-50, R-21, R-22, R-26, R-28. Live evaluation stages (smoke → pilot → details → full) each need explicit owner authorization and are never run by agents on their own (D-38, D-50).
- **Phase 4 — Saved vocabulary and FSRS review: all steps 4.0–4.10 implemented; closeout awaits owner review.** Scope: save, manage, and convert vocabulary items (US-06, US-07, US-14), FSRS review with its dashboard counts (US-08), and item history (US-11); D-51–D-62, plan [.claude/plans/phase-4.md](.claude/plans/phase-4.md) (steps 4.0–4.10, approval clarifications AC-1–AC-6 in the acceptance criteria). Step 4.0 (baseline, decisions, housekeeping) is done and accepted. Step 4.1 (scheduler and time foundations: `ts-fsrs` 6.0.1 with FSRS-6 behind the `Scheduler` port, `localDayStart` with native `Temporal`, named-zone-only time zone contract, `ConflictError` → `409`) is done and accepted. Step 4.2 (migration `0003`: `vocabulary_items`, `cards`, `review_logs`; test resets; E2E ledger check, D-58, D-61) is done and accepted. Step 4.3 (vocabulary use cases: save with card, duplicates, list/search/filter/sort, detail, edit, archive, unarchive, delete; `UnitOfWork`; review's card lifecycle functions; D-54, D-57) is done and accepted. Step 4.4 (translation conversion: preview with one gateway call on a miss, confirm with version, language, proposal, and overwrite checks, no LLM call and no card change; D-56) is done and accepted. Step 4.5 (review engine: queue with interval previews, study counts, answering under the per-user lock with idempotent replay, eligibility checks and the daily new-card limit, item history, card-content port; D-55, D-57, D-62) is done and accepted. Step 4.6 (HTTP API and shared contracts: the vocabulary and review endpoints, `shared/contracts/{vocabulary,review}.ts`; D-63) is done and accepted. Step 4.7 (vocabulary UI: save from search results, `/vocabulary` list, `/vocabulary/[id]` with edit, conversion, archive, delete, card, and history; D-64) is done and accepted. Step 4.8 (review UI: `/review` with reveal, ratings with interval previews, keyboard shortcuts, retry with the same submission, stale-response handling, empty and "All done for now" states, Review navigation entry; D-65) is done and accepted. Step 4.9 (dashboard counts: due, learning, and new cards left today from `GET /api/review/queue?limit=0`, Start review link, loading, error, and limit states, and a word search field that opens the search page; D-66) is done and accepted. Step 4.10 (closeout: full validation, documentation pass, operator SQL, known limitations; D-67) is implemented and awaits owner review.
- **UI alignment with the Figma prototype: all steps U.1–U.6 implemented; U.6 awaits owner review.** Theme, app shell, and every screen; no change to the API, database, or dependencies; D-68, plan [.claude/plans/ui-figma-alignment.md](.claude/plans/ui-figma-alignment.md). Component shapes belong in `app/app.config.ts` and color and font tokens in `app/assets/css/main.css`, not in pages.
- **Phase 5 — Statistics** (the rest of US-10, `stats` module, `/api/stats/overview`): MVP scope, not yet planned.
- Not yet implemented: statistics.

Product decisions that shape all phases (see [DECISIONS.md](docs/DECISIONS.md)): the dashboard is always the landing page (D-18); FSRS review is the only study mode (D-19); no audio controls (D-20); Nitro is the backend, no Fastify for now (D-21); the Figma Make prototype is the visual specification, the PRD wins on conflicts (D-22, D-30); LLM limits (D-27); UUIDv7 IDs from PostgreSQL (D-28); one global advisory lock for LLM reservations (D-44, superseding D-29); Phase 4 scope and design, including FSRS-6 via `ts-fsrs` 6.0.1, recognition-only cards, and the review lock order (D-51–D-62).

## 2. Stack summary

Nuxt 4 (Nitro, Vue 3), TypeScript 6 (strict; not 7, see D-23), Nuxt UI 4 + Tailwind CSS 4, PostgreSQL 18 + Drizzle ORM (`node-postgres`), Better Auth (Google OAuth), Zod 4, ts-fsrs, OpenAI Responses API, Vitest, Playwright, pnpm, Node 26 LTS. See [ARCHITECTURE.md section 1.1](docs/ARCHITECTURE.md#11-technology-baseline) for versions.

## 3. Coding conventions

### TypeScript

- `strict: true`. No `any`, no `@ts-ignore`. Use `unknown` + narrowing. `@ts-expect-error` is allowed only in tests, with a reason.
- Prefer `type` aliases and `interface` for ports. No classes for plain data. Classes are fine for adapters that hold dependencies.
- Named exports only (except where Nuxt/Nitro require a default export: pages, handlers, middleware, plugins).
- No barrel re-exports except each module's `index.ts` (its public API).
- No non-null assertions (`!`) outside tests. Validate instead.

### Naming

- Files and folders: `kebab-case` (`save-vocabulary.ts`). Vue components: `PascalCase.vue`.
- Database: `snake_case` tables and columns. Drizzle schema properties: `camelCase`.
- Use cases are verbs: `saveVocabulary`, `answerReview`, `lookupWord`.
- Ports are nouns describing the capability: `VocabularyRepository`, `LlmGateway`, `MorphologyProvider`, `Clock`.

### Architecture rules (enforced by lint and review)

- `server/core/**` must **not** import from `h3`, `nitropack`, `nuxt`, `#imports`, `#app`, `#shared`, `vue`, or anything under `app/` or `server/api|middleware|utils`. Use relative imports to reach `shared/contracts`.
- Modules interact only through each other's `index.ts`. Never import another module's `domain/`, `application/`, or `infrastructure/` directly.
- A module only writes its own tables (see the ownership table in ARCHITECTURE.md section 4).
- Handlers in `server/api/**` stay thin: `requireUser` → Zod parse → one use case call → map result. No SQL, no business rules, no LLM calls in handlers.
- Only `server/core/modules/llm/infrastructure` may import the `openai` SDK.
- Only `server/core/db` and `*/infrastructure` may import `drizzle-orm` or `pg`.
- Time comes from the injected `Clock`, never `new Date()` / `Date.now()` inside domain or application code.

### Validation and errors

- Every external input is validated with Zod: HTTP bodies, query params, route params, env vars, LLM outputs, and data read from JSON columns.
- Shared request/response schemas live in `shared/contracts/`. Server and client use the same schema.
- Object schemas for requests use `.strict()` and explicit `max()` lengths.
- Use cases return typed results or throw typed domain errors (`NotFoundError`, `ValidationError`, `QuotaExceededError`, ...) from `server/core/shared/errors.ts`. A single mapper in `server/utils` converts them to HTTP status codes. Never leak stack traces or raw provider errors to the client.

### Database

- All schema changes go through Drizzle schema files + `drizzle-kit generate`. Review the generated SQL before committing.
- **Never edit a migration that has been applied anywhere** (including someone's local database after it was committed). Add a new migration instead.
- `timestamptz` only, stored in UTC. Enumerations are `text` + `CHECK`.
- Every query on a user-owned table filters by `user_id`. Multi-row writes that must be atomic use a transaction.
- No raw SQL string concatenation. Use Drizzle's query builder or the `sql` tagged template with parameters.

### Frontend

- Use Nuxt UI components before writing custom ones. Tailwind utility classes for layout. No additional CSS frameworks.
- Mobile-first: design at 360 px wide, then enhance for larger screens.
- Data fetching goes through composables wrapping `$fetch`/`useFetch` with shared contract types.
- Polish text is wrapped with `lang="pl"`. UI strings live in `app/locales/en.ts` (no hard-coded user-facing strings in components), so i18n can be added later.
- Never use `v-html` with user or LLM content.
- Don't render nonfunctional controls (for example audio/pronunciation buttons, D-20). If a feature isn't built, its control isn't shown.
- The [Figma Make prototype](https://www.figma.com/make/VBOPkf1LIvnR9nnCJZAEA7/Polish-Vocabulary-Learning-App) is the **visual specification** for UI screens (D-30). Rebuild screens with Vue + Nuxt UI; never copy its React components, code, or dependencies (D-22). Where it conflicts with the PRD (behavior, scope, deferred features such as audio), the PRD wins. Note each deviation in the change description.

### Style

- Formatting and linting are automated (ESLint via `@nuxt/eslint`, configured at scaffolding time). Don't hand-format against the tool.
- Statements end with semicolons (`stylistic.semi` in `nuxt.config.ts`).
- Control statements always use braces, with the body on the next line (`curly` and `@stylistic/brace-style` in `eslint.config.mjs`).
- Vue SFC block order: `<template>`, then `<script>`, then `<style>` (`vue/block-order`).
- Comments explain constraints the code can't express (why), not what the next line does.

## 4. Security rules

These are mandatory. A change that breaks one of them is not done, even if tests pass.

1. **No secrets in the repository.** No real API keys, client secrets, tokens, or connection strings with real passwords in code, docs, tests, fixtures, or commit messages. `.env` is git-ignored. `.env.example` contains placeholders only.
2. **Secrets stay on the server.** Never put secrets in `runtimeConfig.public`, client bundles, or responses. The OpenAI key, Google client secret, and Better Auth secret are server-only.
3. **LLM calls are server-only** and must go through `LlmGateway` (cache + quota + usage tracking). No direct provider calls from anywhere else, ever.
4. **Authorization on every access.** Every use case touching user data takes `userId` from the authenticated session (never from the request body) and scopes queries by it. Resources owned by other users return 404.
5. **No sensitive data in logs.** Don't log cookies, tokens, OAuth codes, email addresses, full LLM prompts/outputs, or request bodies. Log ids and hashes.
6. **Treat LLM output as untrusted.** Validate with Zod and render as text only.
7. **Treat user input sent to the LLM as data.** Pass it as a delimited input value, never concatenate it into instructions.
8. **CSRF.** Mutating `/api` routes rely on the origin-check middleware and JSON-only bodies. Don't add form-encoded mutation endpoints or bypass the middleware.
9. **Test-only auth bypass** must require both `NODE_ENV=test` and `E2E_AUTH_BYPASS=true`, and must fail startup if enabled in a production build.
10. **Dependencies.** Only well-maintained packages with a clear licence. No packages that post-install arbitrary scripts without review.

## 5. Testing requirements

- **Core changes** (domain, use cases) require Vitest unit tests using in-memory fakes for ports and a fixed `Clock`.
- **Repository or migration changes** require integration tests against the Docker Postgres test database.
- **New or changed endpoints** require tests for: unauthenticated (401), invalid input (400), other user's resource (404), and the happy path.
- **User-visible flows** (dashboard, search, save, review, settings, quota message) require or update a Playwright test, run at both a desktop and a mobile viewport.
- **FSRS scheduling** changes require tests with fixed timestamps and known expected intervals.
- **LLM-related code** uses the fake provider (`LLM_PROVIDER=fake`). Tests and CI must **never** call OpenAI or require a real API key.
- Test tooling loads the developer's `.env`, which may select OpenAI with a real key. Never rely on the `fake` default in a process that inherits it: the E2E web server env is pinned by `tests/support/e2e-server-env.ts`, and the server refuses `E2E_AUTH_BYPASS` with a real provider or any key (D-47). Keep both guards. Any new test process that can reach LLM code must force the fake provider explicitly.
- Bug fixes start with a failing test that reproduces the bug.
- Don't delete or weaken an existing test to make a change pass. If a test is wrong, explain why in the change description.

Validation is risk-based and sized to the MVP (owner direction, 2026-12-21; details in the validation strategy of [.claude/plans/phase-4.md](.claude/plans/phase-4.md)):

- **Within a step:** test our own code and assumptions (adapters, persistence, contracts, transactions, authorization), not third-party internals, with representative cases rather than exhaustive permutations. While debugging, run only the relevant test files; don't rerun the full suite after each fix. Run `pnpm lint` and `pnpm typecheck` once the implementation is stable. A step names any focused extra check it needs (for example `pnpm test:build`, or one Playwright spec).
- **Integration milestones** (steps that join layers or change UI flows, as named in the phase plan): also run `pnpm test`, and Playwright for the affected flows.
- **Phase closeout:** full validation, all of:

```bash
pnpm lint
pnpm typecheck
pnpm test          # unit + integration (requires `docker compose up -d db` and TEST_DATABASE_URL)
pnpm test:e2e      # production build + build-safety check, then e2e build + Playwright
```

- If a test still fails after two focused repair attempts, report it instead of continuing to debug. Every security, database, and LLM safety guard below applies at every level.

- Never set security-relevant library options by relying on defaults; some libraries relax checks under `NODE_ENV=test` (D-32). E2E must run with production-equivalent security settings.
- The E2E session route exists only in the e2e build (D-31). Don't move it into a scanned Nitro directory or add inputs that select a user.
- Integration and E2E tests refuse to run unless `TEST_DATABASE_URL` points to a database whose name ends in `_test`, on a loopback host or a host named exactly in `TEST_DATABASE_ALLOWED_HOSTS` (no wildcards).
- The evaluation harness reaches models only through `createLlmModule` (D-50). Never re-export a real provider constructor from the llm module or add a direct provider path to `tests/eval/`; `tests/eval/paid-call-safety.test.ts` guards this. Any destructive test setup must call `assertConnectedToTestDatabase` (`tests/support/reset-database.ts`) on its connection before modifying data.
- Dependency install scripts are denied by default (`allowBuilds` in `pnpm-workspace.yaml`). If a new dependency needs one, review the script and record the decision there.

## 6. Constraints on autonomous changes

Agents may make focused changes within an approved task. The following need **explicit approval from the owner first**:

- Adding, removing, or major-version-upgrading any dependency (including dev dependencies).
- Changing the architecture: module boundaries, new modules, new ports, new infrastructure (Redis, queues, new services), or moving code out of `server/core`.
- Any change to authentication, session, CSRF, allowlist, or security-related configuration.
- Database migrations that drop or rename tables or columns, or rewrite data.
- Running destructive commands: dropping databases or volumes (`docker compose down -v`), `TRUNCATE`/`DELETE` on non-test databases, `git push --force`, history rewrites.
- Creating or modifying `.env` files, or anything containing credentials.
- Changing LLM models, prompt versions in a way that invalidates the cache broadly, or quota and budget defaults.
- Changing CI configuration or deployment settings.
- Editing `docs/PRD.md` scope (adding or removing features).

Always:

- Keep diffs small and focused on the task. Don't mix refactors with feature work.
- Update docs in the same change when behavior, schema, config, or decisions change (ARCHITECTURE.md, DECISIONS.md, README.md).
- Record new decisions or newly discovered risks in [docs/DECISIONS.md](docs/DECISIONS.md).
- If a requirement is ambiguous or seems wrong, ask instead of guessing.
- Never commit unless asked. Never push.
