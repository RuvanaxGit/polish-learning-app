-- Operator procedures (ARCHITECTURE.md section 16). Run with psql against the
-- app database, setting the variables first, e.g.:
--
--   psql "$DATABASE_URL" -v email='friend@example.com'
--
-- then copy ONE block into the session. Values are passed as psql variables
-- (:'email'), never pasted into the SQL text.
--
-- This file is a collection of procedures: do NOT run it as a whole.
--
-- Conventions
--   [READ ONLY]  inspection query; changes nothing.
--   [MUTATES]    one transaction (BEGIN ... COMMIT); every UPDATE/DELETE is
--                scoped by the block's parameters and RETURNs what it changed.
--                Inspect first, then run the mutation.
--   @params      psql variables the block needs (set with \set name 'value').
-- Every block is executed by tests/integration/operations-sql.test.ts against
-- the *_test database.

-- ===========================================================================
-- Users and access (Phase 2)
-- ===========================================================================

-- @block invite-user
-- [MUTATES] Invite a user (allowlist). Emails are stored lowercased and trimmed.
-- Alternatively add the address to ALLOWED_EMAILS and restart (insert-only).
-- @params email
BEGIN;
INSERT INTO allowed_emails (email, note)
VALUES (lower(btrim(:'email')), 'invited by operator')
ON CONFLICT (email) DO NOTHING;
COMMIT;

-- @block remove-access
-- [MUTATES] Remove a user's access. Deleting the allowlist row blocks future
-- sign-ins; deleting the sessions ends current ones immediately (ARCHITECTURE
-- 8.4). Also remove the address from ALLOWED_EMAILS, or the next restart
-- re-adds it. Their data stays until the account is deleted.
-- @params email
BEGIN;
DELETE FROM allowed_emails WHERE email = lower(btrim(:'email'));
DELETE FROM session
WHERE user_id IN (SELECT id FROM "user" WHERE lower(email) = lower(btrim(:'email')));
COMMIT;

-- @block list-sessions
-- [READ ONLY] A user's active sessions (no tokens).
-- @params email
SELECT s.id, s.created_at, s.expires_at, s.user_agent
FROM session s
JOIN "user" u ON u.id = s.user_id
WHERE lower(u.email) = lower(btrim(:'email')) AND s.expires_at > now()
ORDER BY s.created_at DESC;

-- @block delete-account
-- [MUTATES] Delete an account. Cascades to sessions, accounts, settings,
-- content reports, and all saved vocabulary with its cards and review logs
-- (not recoverable). The shared dictionary is not touched. llm_usage rows keep their history with user_id set to NULL. Remove the
-- allowlist entry too, or the person can sign up again.
-- @params email
BEGIN;
DELETE FROM "user" WHERE lower(email) = lower(btrim(:'email'));
DELETE FROM allowed_emails WHERE email = lower(btrim(:'email'));
COMMIT;

-- ===========================================================================
-- Bad AI content (Phase 3; plan R2-3, DECISIONS D-46)
--
-- Invalidation is a tombstone plus a revision increment on the same row:
--   * Reads treat a tombstoned row as missing, so the next search regenerates
--     it. The revision is part of the LLM cache key, so old cached outputs
--     (in any language) are bypassed and can never bring the content back.
--   * Only ACTIVE rows (invalidated_at IS NULL) are touched. Running a block
--     twice changes nothing the second time, and a revision is never
--     overwritten or decreased.
--   * In-flight requests are not cancelled or touched. A request generated
--     for the old revision can't overwrite the newer state: its result is
--     discarded as stale (the user gets a retryable error, D-46), and the next
--     search regenerates under the new revision.
--   * Nothing is deleted: lexemes, word forms, and llm_cache rows stay (they
--     may be referenced). Saved vocabulary is never affected (snapshots).
-- Normalization in these blocks equals the app's normalize(): NFC, trim,
-- collapse whitespace, lowercase (DECISIONS R-08).
-- ===========================================================================

-- @block open-reports
-- [READ ONLY] Open "report a problem" entries, oldest first, with what they
-- point at. target_id formats: lexeme or word form uuid; '<lexemeId>:<language>'
-- for a translation; the llm_cache id for details.
SELECT r.id AS report_id, r.created_at, r.target_type, r.target_id, r.reason,
       count(*) OVER (PARTITION BY r.target_type, r.target_id) AS open_reports_on_target
FROM content_reports r
WHERE r.status = 'open'
ORDER BY r.created_at
LIMIT 200;

-- @block inspect-analysis
-- [READ ONLY] The stored analysis set of a searched form: one row per analysis.
-- `state` is 'active' or 'invalidated'; `revision` counts invalidations.
-- @params form   the text as a user would search it, e.g. 'Psa'
SELECT m.id AS morph_lookup_id, m.form_key, m.provider_version, m.revision,
       CASE WHEN m.invalidated_at IS NULL THEN 'active' ELSE 'invalidated' END AS state,
       r.rank, l.id AS lexeme_id, l.lemma, l.pos, l.discriminator, w.id AS word_form_id, w.form, w.tag_key
FROM morph_lookups m
LEFT JOIN morph_lookup_results r ON r.morph_lookup_id = m.id
LEFT JOIN word_forms w ON w.id = r.word_form_id
LEFT JOIN lexemes l ON l.id = w.lexeme_id
WHERE m.form_key = normalize(lower(regexp_replace(regexp_replace(normalize(:'form', NFC), '^\s+|\s+$', '', 'g'), '\s+', ' ', 'g')), NFC)
ORDER BY m.provider_version, r.rank;

-- @block invalidate-analysis
-- [MUTATES] Invalidate the analyses of one searched form (all prompt versions
-- of the LLM provider). Expected effect: one row per stored version returned
-- with its new revision; the next search of the form makes one new lookup
-- call (charged to that user) and stores fresh analyses. Zero rows returned:
-- nothing active to invalidate (unknown form, or already invalidated).
-- @params form   the text as a user would search it, e.g. 'Psa'
BEGIN;
UPDATE morph_lookups
SET invalidated_at = now(), revision = revision + 1, updated_at = now()
WHERE form_key = normalize(lower(regexp_replace(regexp_replace(normalize(:'form', NFC), '^\s+|\s+$', '', 'g'), '\s+', ' ', 'g')), NFC)
  AND provider = 'llm'
  AND invalidated_at IS NULL
RETURNING id, form_key, provider_version, revision;
COMMIT;

-- @block inspect-translations
-- [READ ONLY] A lexeme's shared short translations (find the lexeme_id here or
-- via inspect-analysis).
-- @params lemma   dictionary form, e.g. 'pies'
SELECT l.id AS lexeme_id, l.lemma, l.pos, l.discriminator, t.language, t.short_translation, t.revision,
       CASE WHEN t.invalidated_at IS NULL THEN 'active' ELSE 'invalidated' END AS state, t.updated_at
FROM lexemes l
LEFT JOIN lexeme_translations t ON t.lexeme_id = l.id
WHERE l.lemma_key = normalize(lower(regexp_replace(regexp_replace(normalize(:'lemma', NFC), '^\s+|\s+$', '', 'g'), '\s+', ' ', 'g')), NFC)
ORDER BY l.pos, l.discriminator, t.language;

-- @block invalidate-translation
-- [MUTATES] Invalidate one lexeme's short translation in one language.
-- Expected effect: one row returned with the new revision; the next search
-- showing this lexeme in that language makes one short_translation call and
-- replaces the tombstone (only a refill generated for this revision can
-- replace it). Zero rows: no active translation (already invalidated or absent).
-- @params lexeme_id   uuid
-- @params language    ru | en | uk
BEGIN;
UPDATE lexeme_translations
SET invalidated_at = now(), revision = revision + 1, updated_at = now()
WHERE lexeme_id = :'lexeme_id'::uuid
  AND language = :'language'
  AND invalidated_at IS NULL
RETURNING lexeme_id, language, revision;
COMMIT;

-- @block invalidate-details
-- [MUTATES] Invalidate one cached details entry (details have no projection,
-- so the cache row itself is tombstoned). The id is the report's target_id
-- for target_type 'details'. Expected effect: one row returned; the next
-- details request for that lexeme and language regenerates it (the partial
-- unique index allows a new active row). Zero rows: not an active details entry.
-- @params cache_id   uuid
BEGIN;
UPDATE llm_cache
SET invalidated_at = now()
WHERE id = :'cache_id'::uuid
  AND feature = 'details'
  AND invalidated_at IS NULL
RETURNING id, prompt_version, target_language;
COMMIT;

-- @block close-report
-- [MUTATES] Close one open report after handling it. status: 'resolved' (fixed)
-- or 'dismissed' (not a problem). Once closed, the user can report the target
-- again. Zero rows: not open.
-- @params report_id   uuid
-- @params status      resolved | dismissed
BEGIN;
UPDATE content_reports
SET status = :'status'
WHERE id = :'report_id'::uuid
  AND status = 'open'
  AND :'status' IN ('resolved', 'dismissed')
RETURNING id, target_type, target_id, status;
COMMIT;

-- ===========================================================================
-- LLM usage and spend (Phase 3; ARCHITECTURE 9.2.1, PRD US-13)
--
-- llm_usage is the only ledger. charged_* is what counts: in-flight
-- (reserved) and abandoned rows are charged at their estimate, settled rows
-- at their actual cost; cache hits, deduplicated requests, and refusals are 0.
-- Amounts are integer micro-USD (1 USD = 1,000,000). Windows are UTC.
-- These are the app's ESTIMATES: compare with the provider's billing (OD-09).
-- @params from, to   UTC dates, half-open [from, to), e.g. '2026-11-01', '2026-12-01'
-- ===========================================================================

-- @block spend-by-day
-- [READ ONLY] Estimated spend and counted requests per UTC day.
-- @params from, to
SELECT (created_at AT TIME ZONE 'UTC')::date AS day,
       round(sum(charged_cost_micro_usd) / 1e6, 4) AS charged_usd,
       count(*) FILTER (WHERE status IN ('reserved', 'succeeded', 'failed', 'abandoned')) AS counted_requests,
       count(*) FILTER (WHERE status = 'failed') AS failed,
       count(*) FILTER (WHERE status = 'reserved') AS in_flight_or_stuck,
       sum(charged_tokens) AS charged_tokens
FROM llm_usage
WHERE created_at >= (:'from')::date::timestamp AT TIME ZONE 'UTC'
  AND created_at < (:'to')::date::timestamp AT TIME ZONE 'UTC'
GROUP BY 1
ORDER BY 1;

-- @block spend-by-user-day
-- [READ ONLY] Cost per user per UTC day (user_id only; join "user" if needed).
-- user_id NULL = system jobs or deleted accounts.
-- @params from, to
SELECT (created_at AT TIME ZONE 'UTC')::date AS day, user_id,
       round(sum(charged_cost_micro_usd) / 1e6, 4) AS charged_usd,
       count(*) FILTER (WHERE status IN ('reserved', 'succeeded', 'failed', 'abandoned') AND quota_bucket = 'lookup') AS lookups,
       count(*) FILTER (WHERE status IN ('reserved', 'succeeded', 'failed', 'abandoned') AND quota_bucket = 'details') AS details,
       sum(charged_tokens) AS charged_tokens
FROM llm_usage
WHERE created_at >= (:'from')::date::timestamp AT TIME ZONE 'UTC'
  AND created_at < (:'to')::date::timestamp AT TIME ZONE 'UTC'
GROUP BY 1, 2
ORDER BY 1, charged_usd DESC;

-- @block spend-by-model
-- [READ ONLY] Spend and provider-reported tokens per feature and model, with
-- the estimate for comparison (settled rows only).
-- @params from, to
SELECT feature, model,
       count(*) FILTER (WHERE status IN ('succeeded', 'failed')) AS settled_requests,
       round(sum(charged_cost_micro_usd) FILTER (WHERE status IN ('succeeded', 'failed')) / 1e6, 4) AS charged_usd,
       round(sum(estimated_cost_micro_usd) FILTER (WHERE status IN ('succeeded', 'failed')) / 1e6, 4) AS estimated_usd,
       sum(input_tokens) AS input_tokens, sum(cached_input_tokens) AS cached_input_tokens, sum(output_tokens) AS output_tokens
FROM llm_usage
WHERE created_at >= (:'from')::date::timestamp AT TIME ZONE 'UTC'
  AND created_at < (:'to')::date::timestamp AT TIME ZONE 'UTC'
GROUP BY 1, 2
ORDER BY 1, 2;

-- @block cache-hit-rate
-- [READ ONLY] Gateway cache-hit rate per feature: of the requests that reached
-- the LLM gateway, how many were answered from llm_cache. Searches answered
-- directly from the stored dictionary never reach the gateway and are not in
-- the ledger (D-46), so the share of free searches is higher than this rate.
-- @params from, to
SELECT feature,
       count(*) FILTER (WHERE status = 'cache_hit') AS cache_hits,
       count(*) FILTER (WHERE status = 'deduplicated') AS deduplicated,
       count(*) FILTER (WHERE status IN ('succeeded', 'failed', 'reserved', 'abandoned')) AS provider_calls,
       count(*) FILTER (WHERE status IN ('refused_quota', 'refused_budget', 'refused_disabled')) AS refused,
       round(100.0 * count(*) FILTER (WHERE status = 'cache_hit')
             / nullif(count(*) FILTER (WHERE status IN ('cache_hit', 'succeeded', 'failed', 'reserved', 'abandoned')), 0), 1) AS cache_hit_pct
FROM llm_usage
WHERE created_at >= (:'from')::date::timestamp AT TIME ZONE 'UTC'
  AND created_at < (:'to')::date::timestamp AT TIME ZONE 'UTC'
GROUP BY 1
ORDER BY 1;

-- ===========================================================================
-- Stale reservations (plan P-3, N-6; DECISIONS D-45)
--
-- A `reserved` row normally lasts seconds (timeouts: 10 s lookup, 30 s
-- details). One that stays reserved means its settlement failed or the process
-- died. It already counts at its estimate, which is conservative: the
-- provider has probably billed it. Marking it `abandoned` is bookkeeping
-- only: the charge, the user's quota, and the budgets do not change, and a
-- late settlement can still overwrite it (settlement accepts reserved and
-- abandoned rows). There is no automatic sweep: recovery is per row, by id.
-- ===========================================================================

-- @block stale-reservations
-- [READ ONLY] Reservations older than a threshold (never less than 10 minutes).
-- @params older_than   interval, e.g. '1 hour'
SELECT id AS usage_id, created_at, now() - created_at AS age, user_id, feature, model,
       estimated_tokens, estimated_cost_micro_usd
FROM llm_usage
WHERE status = 'reserved'
  AND created_at < now() - greatest((:'older_than')::interval, interval '10 minutes')
ORDER BY created_at;

-- @block abandon-reservation
-- [MUTATES] Mark ONE stale reservation as abandoned. Refuses rows younger than
-- 10 minutes or not reserved (zero rows returned). Charged amounts stay at
-- the estimate (enforced by a CHECK constraint).
-- @params usage_id   uuid, from stale-reservations
BEGIN;
UPDATE llm_usage
SET status = 'abandoned', finished_at = now(), error_code = 'abandoned_by_operator'
WHERE id = :'usage_id'::uuid
  AND status = 'reserved'
  AND created_at < now() - interval '10 minutes'
RETURNING id, created_at, charged_tokens, charged_cost_micro_usd;
COMMIT;
