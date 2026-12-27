import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth';
import { lexemes, normalizedKey, posDiscriminator, wordForms } from './dictionary';

// Owned by the vocabulary module (ARCHITECTURE.md sections 4 and 7.4; D-54,
// D-58). Saved items are snapshots: lists and cards never read dictionary
// tables. References to the shared dictionary are RESTRICT, so dictionary
// cleanup can never delete user data (ARCHITECTURE section 16).

export const vocabularyItems = pgTable('vocabulary_items', {
  id: uuid().primaryKey().default(sql`uuidv7()`),
  userId: uuid().notNull().references(() => user.id, { onDelete: 'cascade' }),
  kind: text().notNull(),
  lexemeId: uuid().notNull().references(() => lexemes.id, { onDelete: 'restrict' }),
  // Form items: the reading the user picked, tied to the same lexeme by the
  // composite key below. The item itself stands for the spelling (form_key)
  // and holds every known reading in form_tags (D-54, AC-5).
  wordFormId: uuid(),
  // What the card shows: the lemma or the form, as displayed.
  frontText: text().notNull(),
  // Snapshot of the lexeme identity at save time.
  lemma: text().notNull(),
  pos: text().notNull(),
  discriminator: text().notNull(),
  // Form items only: the normalized spelling and every known reading
  // (GrammaticalTags[], validated by Zod on write and read).
  formKey: text(),
  formTags: jsonb(),
  translation: text().notNull(),
  translationLanguage: text().notNull(),
  translationSource: text().notNull(),
  note: text(),
  // What the user typed when the item was found.
  sourceQuery: text(),
  // Optimistic-concurrency token for edits and conversion (D-54).
  version: integer().notNull().default(1),
  archivedAt: timestamp({ withTimezone: true }),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, table => [
  // Target of the cards' composite key: a card always belongs to its item's owner (D-58).
  unique('vocabulary_items_id_user_unique').on(table.id, table.userId),
  foreignKey({
    name: 'vocabulary_items_word_form_lexeme_fk',
    columns: [table.wordFormId, table.lexemeId],
    foreignColumns: [wordForms.id, wordForms.lexemeId],
  }).onDelete('restrict'),
  uniqueIndex('vocabulary_items_lemma_unique').on(table.userId, table.lexemeId).where(sql`kind = 'lemma'`),
  uniqueIndex('vocabulary_items_form_unique').on(table.userId, table.lexemeId, table.formKey).where(sql`kind = 'form'`),
  index('vocabulary_items_user_created_idx').on(table.userId, table.createdAt),
  check('vocabulary_items_kind', sql`(${table.kind} = 'lemma' AND ${table.wordFormId} IS NULL AND ${table.formKey} IS NULL AND ${table.formTags} IS NULL) OR (${table.kind} = 'form' AND ${table.wordFormId} IS NOT NULL AND ${table.formKey} IS NOT NULL AND ${table.formTags} IS NOT NULL)`),
  check('vocabulary_items_front_text', sql`char_length(${table.frontText}) BETWEEN 1 AND 100`),
  check('vocabulary_items_lemma', sql`char_length(${table.lemma}) BETWEEN 1 AND 100`),
  check('vocabulary_items_pos_discriminator', posDiscriminator(table.pos, table.discriminator)),
  check('vocabulary_items_form_key', sql`${table.formKey} IS NULL OR (${normalizedKey(table.formKey)})`),
  check('vocabulary_items_form_tags', sql`${table.formTags} IS NULL OR (jsonb_typeof(${table.formTags}) = 'array' AND jsonb_array_length(${table.formTags}) BETWEEN 1 AND 16)`),
  check('vocabulary_items_translation', sql`char_length(${table.translation}) BETWEEN 1 AND 300 AND btrim(${table.translation}) <> ''`),
  check('vocabulary_items_translation_language', sql`${table.translationLanguage} IN ('ru', 'en', 'uk')`),
  check('vocabulary_items_translation_source', sql`${table.translationSource} IN ('generated', 'edited')`),
  check('vocabulary_items_note', sql`${table.note} IS NULL OR char_length(${table.note}) <= 1000`),
  check('vocabulary_items_source_query', sql`${table.sourceQuery} IS NULL OR char_length(${table.sourceQuery}) BETWEEN 1 AND 300`),
  check('vocabulary_items_version', sql`${table.version} >= 1`),
]);
