import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth';
import { llmCache } from './llm';

// Owned by the dictionary module (ARCHITECTURE.md sections 4 and 7.3; Phase 3
// plan revision 2, sections 5.2 and R2-3). Shared across users: no user_id,
// except content_reports.
//
// Every column that is part of a unique constraint is NOT NULL, so NULL can
// never be used to bypass uniqueness (no NULLS NOT DISTINCT needed). In
// particular a lexeme without gender or aspect has discriminator '' (never
// NULL), and the identity (lemma_key, pos, discriminator) is always complete.

/**
 * A lookup/identity key as produced by normalize() (server/core/shared/text.ts):
 * non-empty, NFC, lowercase, trimmed, single spaces, at most 100 code points.
 * The database cannot run normalize() itself; these checks reject keys that
 * no correct writer can produce.
 */
export function normalizedKey(column: AnyPgColumn): SQL {
  return sql`${column} <> '' AND ${column} IS NFC NORMALIZED AND ${column} = lower(${column}) AND ${column} = btrim(${column}) AND ${column} !~ '\\s\\s' AND char_length(${column}) <= 100`;
}

/** Part of speech and its discriminator, as for lexemes (also used by vocabulary snapshots). */
export function posDiscriminator(pos: AnyPgColumn, discriminator: AnyPgColumn): SQL {
  return sql`(${pos} = 'noun' AND ${discriminator} IN ('m1', 'm2', 'm3', 'f', 'n', 'pt')) OR (${pos} = 'verb' AND ${discriminator} IN ('impf', 'pf', 'biasp')) OR (${pos} IN ('adj', 'adv', 'pron', 'num', 'prep', 'conj', 'part', 'interj', 'phrase') AND ${discriminator} = '')`;
}

const SOURCES = sql`('llm', 'dictionary', 'user')`;

export const lexemes = pgTable('lexemes', {
  id: uuid().primaryKey().default(sql`uuidv7()`),
  // As displayed (first-seen casing), e.g. 'pies', 'Kraków'.
  lemma: text().notNull(),
  lemmaKey: text().notNull(),
  pos: text().notNull(),
  // Derived by code (shared/dictionary/lexeme-identity.ts); '' when not applicable.
  discriminator: text().notNull().default(''),
  source: text().notNull(),
  sourceVersion: text().notNull(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, table => [
  unique('lexemes_identity_unique').on(table.lemmaKey, table.pos, table.discriminator),
  check('lexemes_lemma', sql`char_length(${table.lemma}) BETWEEN 1 AND 100`),
  check('lexemes_lemma_key', normalizedKey(table.lemmaKey)),
  check('lexemes_pos', sql`${table.pos} IN ('noun', 'verb', 'adj', 'adv', 'pron', 'num', 'prep', 'conj', 'part', 'interj', 'phrase')`),
  check('lexemes_pos_discriminator', sql`(${table.pos} = 'noun' AND ${table.discriminator} IN ('m1', 'm2', 'm3', 'f', 'n', 'pt')) OR (${table.pos} = 'verb' AND ${table.discriminator} IN ('impf', 'pf', 'biasp')) OR (${table.pos} NOT IN ('noun', 'verb') AND ${table.discriminator} = '')`),
  check('lexemes_source', sql`${table.source} IN ${SOURCES}`),
  check('lexemes_source_version', sql`length(${table.sourceVersion}) BETWEEN 1 AND 100`),
]);

export const wordForms = pgTable('word_forms', {
  id: uuid().primaryKey().default(sql`uuidv7()`),
  lexemeId: uuid().notNull().references(() => lexemes.id, { onDelete: 'cascade' }),
  form: text().notNull(),
  formKey: text().notNull(),
  // GrammaticalTags, validated by Zod on write and read.
  tags: jsonb().notNull(),
  // buildTagKey(tags) in the canonical convention (D-41); '' when there are no tags.
  tagKey: text().notNull(),
  source: text().notNull(),
  sourceVersion: text().notNull(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, table => [
  unique('word_forms_identity_unique').on(table.lexemeId, table.formKey, table.tagKey),
  // Target of the composite foreign key from vocabulary_items (Phase 4), created now.
  unique('word_forms_id_lexeme_unique').on(table.id, table.lexemeId),
  index('word_forms_form_key_idx').on(table.formKey),
  check('word_forms_form', sql`char_length(${table.form}) BETWEEN 1 AND 100`),
  check('word_forms_form_key', normalizedKey(table.formKey)),
  check('word_forms_tags_object', sql`jsonb_typeof(${table.tags}) = 'object'`),
  // Shape only (known categories, simple values, '|' separated); the canonical
  // order and values come from the single buildTagKey function.
  check('word_forms_tag_key', sql`${table.tagKey} ~ '^((verbForm|case|number|gender|person|tense|mood|degree)=[a-z0-9]+(\\|(verbForm|case|number|gender|person|tense|mood|degree)=[a-z0-9]+)*)?$'`),
  check('word_forms_source', sql`${table.source} IN ${SOURCES}`),
  check('word_forms_source_version', sql`length(${table.sourceVersion}) BETWEEN 1 AND 100`),
]);

/**
 * "This input was fully analyzed by provider X, version Y."
 * Lifecycle (R2-3, tombstone + revision): one row per (form_key, provider,
 * provider_version), never duplicated. Invalidation sets invalidated_at and
 * increments revision on the same row; re-projection clears invalidated_at
 * with a conditional UPDATE (WHERE invalidated_at IS NOT NULL AND revision = $r)
 * and replaces the results. Old results are not kept; revision counts how often
 * the row was invalidated and is part of the lookup cache input.
 */
export const morphLookups = pgTable('morph_lookups', {
  id: uuid().primaryKey().default(sql`uuidv7()`),
  formKey: text().notNull(),
  provider: text().notNull(),
  providerVersion: text().notNull(),
  isPolish: boolean().notNull(),
  // e.g. 'żółw' for 'zolw'.
  suggestion: text(),
  revision: integer().notNull().default(0),
  invalidatedAt: timestamp({ withTimezone: true }),
  // Where the projection came from (exact join for invalidation, plan C-3).
  llmCacheId: uuid().references(() => llmCache.id, { onDelete: 'set null' }),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, table => [
  unique('morph_lookups_identity_unique').on(table.formKey, table.provider, table.providerVersion),
  check('morph_lookups_form_key', normalizedKey(table.formKey)),
  check('morph_lookups_provider', sql`length(${table.provider}) BETWEEN 1 AND 50`),
  check('morph_lookups_provider_version', sql`length(${table.providerVersion}) BETWEEN 1 AND 100`),
  check('morph_lookups_suggestion', sql`${table.suggestion} IS NULL OR char_length(${table.suggestion}) BETWEEN 1 AND 100`),
  check('morph_lookups_revision', sql`${table.revision} >= 0`),
]);

/** Ranked analyses of a morph lookup, with real foreign keys (no uuid[] arrays). */
export const morphLookupResults = pgTable('morph_lookup_results', {
  morphLookupId: uuid().notNull().references(() => morphLookups.id, { onDelete: 'cascade' }),
  // 0 = most likely.
  rank: smallint().notNull(),
  wordFormId: uuid().notNull().references(() => wordForms.id, { onDelete: 'cascade' }),
}, table => [
  primaryKey({ name: 'morph_lookup_results_pk', columns: [table.morphLookupId, table.rank] }),
  unique('morph_lookup_results_word_form_unique').on(table.morphLookupId, table.wordFormId),
  index('morph_lookup_results_word_form_idx').on(table.wordFormId),
  check('morph_lookup_results_rank', sql`${table.rank} BETWEEN 0 AND 15`),
]);

/**
 * Shared short translations; never read by cards (cards use their snapshot).
 * Lifecycle (R2-3, tombstone + revision): one row per (lexeme, language).
 * Invalidation sets invalidated_at and increments revision; lookup projections
 * insert only if absent (a tombstone blocks revival from old cached lookups);
 * a fresh short_translation replaces a tombstone with
 * ON CONFLICT ... DO UPDATE ... WHERE invalidated_at IS NOT NULL AND revision = excluded.revision.
 * History is not kept in this table (the source llm_cache rows remain).
 */
export const lexemeTranslations = pgTable('lexeme_translations', {
  lexemeId: uuid().notNull().references(() => lexemes.id, { onDelete: 'cascade' }),
  language: text().notNull(),
  shortTranslation: text().notNull(),
  source: text().notNull(),
  sourceVersion: text().notNull(),
  revision: integer().notNull().default(0),
  invalidatedAt: timestamp({ withTimezone: true }),
  llmCacheId: uuid().references(() => llmCache.id, { onDelete: 'set null' }),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, table => [
  primaryKey({ name: 'lexeme_translations_pk', columns: [table.lexemeId, table.language] }),
  check('lexeme_translations_language', sql`${table.language} IN ('ru', 'en', 'uk')`),
  check('lexeme_translations_text', sql`char_length(${table.shortTranslation}) BETWEEN 1 AND 300`),
  check('lexeme_translations_source', sql`${table.source} IN ${SOURCES}`),
  check('lexeme_translations_source_version', sql`length(${table.sourceVersion}) BETWEEN 1 AND 100`),
  check('lexeme_translations_revision', sql`${table.revision} >= 0`),
]);

/** "Report a problem" (US-04). One open report per user and target. */
export const contentReports = pgTable('content_reports', {
  id: uuid().primaryKey().default(sql`uuidv7()`),
  userId: uuid().notNull().references(() => user.id, { onDelete: 'cascade' }),
  targetType: text().notNull(),
  // Lexeme or word form id, '<lexemeId>:<language>' for translations, or the details cache entry id (llm_cache.id) for details.
  targetId: text().notNull(),
  reason: text(),
  status: text().notNull().default('open'),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, table => [
  uniqueIndex('content_reports_open_unique').on(table.userId, table.targetType, table.targetId).where(sql`status = 'open'`),
  index('content_reports_status_created_idx').on(table.status, table.createdAt),
  check('content_reports_target_type', sql`${table.targetType} IN ('lexeme', 'word_form', 'translation', 'details')`),
  check('content_reports_target_id', sql`length(${table.targetId}) BETWEEN 1 AND 200`),
  check('content_reports_reason', sql`${table.reason} IS NULL OR char_length(${table.reason}) <= 500`),
  check('content_reports_status', sql`${table.status} IN ('open', 'resolved', 'dismissed')`),
]);
