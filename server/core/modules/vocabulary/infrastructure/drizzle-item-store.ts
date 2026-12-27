import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Transaction } from '../../../db/client';
import { vocabularyItems } from '../../../db/schema/vocabulary';
import type { ItemStore } from '../application/ports';
import { TRANSLATION_SOURCES } from '../domain/item';
import { isUuid, selectItem } from './card-read-queries';

/** `vocabulary_items` access bound to one transaction (D-57). */
export function createDrizzleItemStore(tx: Transaction): ItemStore {
  const owned = (userId: string, itemId: string) => and(eq(vocabularyItems.id, itemId), eq(vocabularyItems.userId, userId));

  return {
    async insertIfAbsent(userId, snapshot) {
      // No conflict target: the partial unique indexes (lemma, form) are the natural keys (D-54).
      // A concurrent insert of the same key waits here, then sees the committed row.
      const [row] = await tx.insert(vocabularyItems)
        .values({ userId, ...snapshot, formTags: snapshot.formTags === null ? null : [...snapshot.formTags] })
        .onConflictDoNothing()
        .returning({ id: vocabularyItems.id });
      return row?.id ?? null;
    },

    async findIdByNaturalKey(userId, kind, lexemeId, formKey) {
      const [row] = await tx.select({ id: vocabularyItems.id }).from(vocabularyItems)
        .where(and(
          eq(vocabularyItems.userId, userId),
          eq(vocabularyItems.kind, kind),
          eq(vocabularyItems.lexemeId, lexemeId),
          formKey === null ? isNull(vocabularyItems.formKey) : eq(vocabularyItems.formKey, formKey),
        ))
        .limit(1);
      return row?.id ?? null;
    },

    async lock(userId, itemId) {
      if (!isUuid(itemId)) {
        return null;
      }
      const [row] = await tx.select({
        id: vocabularyItems.id,
        version: vocabularyItems.version,
        archivedAt: vocabularyItems.archivedAt,
        translation: vocabularyItems.translation,
        translationSource: vocabularyItems.translationSource,
        note: vocabularyItems.note,
      }).from(vocabularyItems).where(owned(userId, itemId)).for('update');
      if (!row) {
        return null;
      }
      const translationSource = TRANSLATION_SOURCES.find(source => source === row.translationSource);
      if (!translationSource) {
        throw new Error('Unexpected translation_source in vocabulary_items');
      }
      return { ...row, translationSource };
    },

    async update(userId, itemId, changes, bumpVersion) {
      await tx.update(vocabularyItems)
        .set({
          ...changes,
          updatedAt: sql`now()`,
          ...(bumpVersion ? { version: sql`${vocabularyItems.version} + 1` } : {}),
        })
        .where(owned(userId, itemId));
    },

    async delete(userId, itemId) {
      if (!isUuid(itemId)) {
        return false;
      }
      const rows = await tx.delete(vocabularyItems).where(owned(userId, itemId)).returning({ id: vocabularyItems.id });
      return rows.length > 0;
    },

    get: (userId, itemId) => selectItem(tx, userId, itemId),
  };
}
