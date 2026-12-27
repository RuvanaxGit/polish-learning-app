import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { grammaticalTagsSchema } from '../../../../../shared/contracts/dictionary';
import { translationLanguages } from '../../../../../shared/contracts/settings';
import type { Database } from '../../../db/client';
import { vocabularyItems } from '../../../db/schema/vocabulary';
import type { CardContent, CardContentReader } from '../../review/index';
import { ITEM_KINDS } from '../domain/item';

// Review's card-content port, implemented by vocabulary (D-57): what a card
// shows comes from the item's snapshot, never from the dictionary (PRD 4.1).
// A plain read without row locks, called after the answer transaction.

const contentSchema = z.object({
  kind: z.enum(ITEM_KINDS),
  formTags: z.array(grammaticalTagsSchema).nullable(),
  translationLanguage: z.enum(translationLanguages),
});

export function createCardContentReader(db: Database): CardContentReader {
  return {
    async contentFor(userId, vocabularyItemIds) {
      const contents = new Map<string, CardContent>();
      if (vocabularyItemIds.length === 0) {
        return contents;
      }
      const rows = await db.select({
        id: vocabularyItems.id,
        kind: vocabularyItems.kind,
        frontText: vocabularyItems.frontText,
        lemma: vocabularyItems.lemma,
        formTags: vocabularyItems.formTags,
        translation: vocabularyItems.translation,
        translationLanguage: vocabularyItems.translationLanguage,
        note: vocabularyItems.note,
      }).from(vocabularyItems)
        .where(and(eq(vocabularyItems.userId, userId), inArray(vocabularyItems.id, [...vocabularyItemIds])));
      for (const row of rows) {
        const parsed = contentSchema.parse(row);
        contents.set(row.id, {
          kind: parsed.kind,
          frontText: row.frontText,
          lemma: row.lemma,
          formTags: parsed.formTags,
          translation: row.translation,
          translationLanguage: parsed.translationLanguage,
          note: row.note,
        });
      }
      return contents;
    },
  };
}
