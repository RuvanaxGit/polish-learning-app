import { and, asc, count, desc, eq, ilike, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';
import { discriminators, grammaticalTagsSchema, partsOfSpeech } from '../../../../../shared/contracts/dictionary';
import { translationLanguages } from '../../../../../shared/contracts/settings';
import type { Database, Transaction } from '../../../db/client';
import { cards } from '../../../db/schema/review';
import { vocabularyItems } from '../../../db/schema/vocabulary';
import { CARD_STATES } from '../../review/index';
import { ITEM_KINDS, TRANSLATION_SOURCES } from '../domain/item';
import type { VocabularyItem, VocabularyListQuery } from '../domain/item';
import type { VocabularyReader } from '../application/ports';

// The one vocabulary file that reads review's `cards` table (D-57 item 6):
// select-only, for sorting by due date and showing the card's state. A lint
// rule keeps review's tables out of every other vocabulary file. Review owns
// and writes the table; nothing here locks or changes it.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

// Stored values are validated on read (AGENTS.md: data from JSON columns).
const rowSchema = z.object({
  kind: z.enum(ITEM_KINDS),
  pos: z.enum(partsOfSpeech),
  discriminator: z.enum(discriminators),
  formTags: z.array(grammaticalTagsSchema).nullable(),
  translationLanguage: z.enum(translationLanguages),
  translationSource: z.enum(TRANSLATION_SOURCES),
  cardState: z.union(CARD_STATES.map(state => z.literal(state))),
});

const columns = {
  id: vocabularyItems.id,
  kind: vocabularyItems.kind,
  lexemeId: vocabularyItems.lexemeId,
  wordFormId: vocabularyItems.wordFormId,
  frontText: vocabularyItems.frontText,
  lemma: vocabularyItems.lemma,
  pos: vocabularyItems.pos,
  discriminator: vocabularyItems.discriminator,
  formKey: vocabularyItems.formKey,
  formTags: vocabularyItems.formTags,
  translation: vocabularyItems.translation,
  translationLanguage: vocabularyItems.translationLanguage,
  translationSource: vocabularyItems.translationSource,
  note: vocabularyItems.note,
  sourceQuery: vocabularyItems.sourceQuery,
  version: vocabularyItems.version,
  archivedAt: vocabularyItems.archivedAt,
  createdAt: vocabularyItems.createdAt,
  updatedAt: vocabularyItems.updatedAt,
  cardId: cards.id,
  cardState: cards.state,
  cardDueAt: cards.dueAt,
  cardReps: cards.reps,
  cardLapses: cards.lapses,
  cardLastReviewAt: cards.lastReviewAt,
  cardVersion: cards.version,
  cardSuspendedAt: cards.suspendedAt,
};

// Every item has exactly one recognition card (D-53, D-54), so an inner join loses nothing.
function selectWithCard(executor: Database | Transaction) {
  return executor.select(columns).from(vocabularyItems)
    .innerJoin(cards, and(eq(cards.vocabularyItemId, vocabularyItems.id), eq(cards.userId, vocabularyItems.userId)));
}

type Row = Awaited<ReturnType<typeof selectWithCard>>[number];

function toItem(row: Row): VocabularyItem {
  const parsed = rowSchema.parse(row);
  return {
    id: row.id,
    kind: parsed.kind,
    lexemeId: row.lexemeId,
    wordFormId: row.wordFormId,
    frontText: row.frontText,
    lemma: row.lemma,
    pos: parsed.pos,
    discriminator: parsed.discriminator,
    formKey: row.formKey,
    formTags: parsed.formTags,
    translation: row.translation,
    translationLanguage: parsed.translationLanguage,
    translationSource: parsed.translationSource,
    note: row.note,
    sourceQuery: row.sourceQuery,
    version: row.version,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    card: {
      id: row.cardId,
      state: parsed.cardState,
      dueAt: row.cardDueAt,
      reps: row.cardReps,
      lapses: row.cardLapses,
      lastReviewAt: row.cardLastReviewAt,
      version: row.cardVersion,
      suspended: row.cardSuspendedAt !== null,
    },
  };
}

/** One item with its card, or null (unknown id or another user's item). */
export async function selectItem(executor: Database | Transaction, userId: string, itemId: string): Promise<VocabularyItem | null> {
  if (!isUuid(itemId)) {
    return null;
  }
  const [row] = await selectWithCard(executor)
    .where(and(eq(vocabularyItems.id, itemId), eq(vocabularyItems.userId, userId)))
    .limit(1);
  return row ? toItem(row) : null;
}

/** `\`, `%`, and `_` match themselves (LIKE's default escape character is the backslash). */
export function likePattern(search: string): string {
  return `%${search.replace(/[\\%_]/gu, character => `\\${character}`)}%`;
}

function listFilter(userId: string, query: VocabularyListQuery): SQL | undefined {
  const pattern = query.search === null ? null : likePattern(query.search);
  return and(
    eq(vocabularyItems.userId, userId),
    query.archived === 'active' ? isNull(vocabularyItems.archivedAt) : undefined,
    query.archived === 'archived' ? isNotNull(vocabularyItems.archivedAt) : undefined,
    query.kind === null ? undefined : eq(vocabularyItems.kind, query.kind),
    query.pos === null ? undefined : eq(vocabularyItems.pos, query.pos),
    query.language === null ? undefined : eq(vocabularyItems.translationLanguage, query.language),
    pattern === null
      ? undefined
      : or(ilike(vocabularyItems.frontText, pattern), ilike(vocabularyItems.lemma, pattern), ilike(vocabularyItems.translation, pattern)),
  );
}

function listOrder(query: VocabularyListQuery): SQL[] {
  switch (query.sort) {
    case 'added':
      return [desc(vocabularyItems.createdAt), desc(vocabularyItems.id)];
    case 'due':
      return [asc(cards.dueAt), asc(vocabularyItems.createdAt), asc(vocabularyItems.id)];
    case 'alphabetical':
      // ICU Polish collation (ą after a, ł after l), present in the PostgreSQL image (checked by an integration test).
      return [sql`${vocabularyItems.frontText} COLLATE "pl-x-icu"`, asc(vocabularyItems.id)];
  }
}

export function createVocabularyReader(db: Database): VocabularyReader {
  return {
    async list(userId, query) {
      const where = listFilter(userId, query);
      const rows = await selectWithCard(db)
        .where(where)
        .orderBy(...listOrder(query))
        .limit(query.limit)
        .offset(query.offset);
      const [total] = await db.select({ n: count() }).from(vocabularyItems).where(where);
      return { items: rows.map(toItem), total: total?.n ?? 0 };
    },
    get: (userId, itemId) => selectItem(db, userId, itemId),
  };
}
