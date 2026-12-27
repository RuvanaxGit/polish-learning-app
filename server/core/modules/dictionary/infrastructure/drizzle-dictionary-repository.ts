import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { discriminators, grammaticalTagsSchema, partsOfSpeech } from '../../../../../shared/contracts/dictionary';
import type { Discriminator, PartOfSpeech } from '../../../../../shared/contracts/dictionary';
import type { Database } from '../../../db/client';
import { lexemes, lexemeTranslations, morphLookupResults, morphLookups, wordForms } from '../../../db/schema/dictionary';
import type { DictionaryRepository, LookupRead, ProjectionOutcome, StoredAnalysis, StoredLexeme } from '../application/ports';
import { compareLexemeKeys, lexemeKeyString } from '../domain/projection';
import type { LexemeKey, ProjectedLookup } from '../domain/projection';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

function asPos(value: string): PartOfSpeech {
  if (!(partsOfSpeech as readonly string[]).includes(value)) {
    throw new Error('Unexpected pos in lexemes');
  }
  return value as PartOfSpeech;
}

function asDiscriminator(value: string): Discriminator {
  if (!(discriminators as readonly string[]).includes(value)) {
    throw new Error('Unexpected discriminator in lexemes');
  }
  return value as Discriminator;
}

function lexemeMatch(keys: readonly LexemeKey[]): SQL | undefined {
  return or(...keys.map(key => and(eq(lexemes.lemmaKey, key.lemmaKey), eq(lexemes.pos, key.pos), eq(lexemes.discriminator, key.discriminator))));
}

/**
 * Inserts the lexemes, word forms, and ranked results of an adopted output.
 * Rows are written in natural-key order, so concurrent projections with
 * overlapping keys cannot deadlock (plan 5.3); existing rows are reused
 * (insert-if-absent, then select by natural key).
 */
async function writeAnalyses(tx: Transaction, lookupId: string, projected: ProjectedLookup, source: Readonly<{ version: string }>): Promise<Map<string, string>> {
  const lexemeIds = new Map<string, string>();
  const uniqueLexemes = [...new Map(projected.analyses.map(analysis => [lexemeKeyString(analysis.lexeme), analysis.lexeme])).values()].sort(compareLexemeKeys);
  if (uniqueLexemes.length === 0) {
    return lexemeIds;
  }

  await tx.insert(lexemes)
    .values(uniqueLexemes.map(lexeme => ({ lemma: lexeme.lemma, lemmaKey: lexeme.lemmaKey, pos: lexeme.pos, discriminator: lexeme.discriminator, source: 'llm', sourceVersion: source.version })))
    .onConflictDoNothing({ target: [lexemes.lemmaKey, lexemes.pos, lexemes.discriminator] });
  const lexemeRows = await tx.select({ id: lexemes.id, lemmaKey: lexemes.lemmaKey, pos: lexemes.pos, discriminator: lexemes.discriminator })
    .from(lexemes).where(lexemeMatch(uniqueLexemes));
  for (const row of lexemeRows) {
    lexemeIds.set(lexemeKeyString({ lemmaKey: row.lemmaKey, pos: asPos(row.pos), discriminator: asDiscriminator(row.discriminator) }), row.id);
  }

  const forms = projected.analyses.map((analysis) => {
    const lexemeId = lexemeIds.get(lexemeKeyString(analysis.lexeme));
    if (!lexemeId) {
      throw new Error('lexeme missing after upsert');
    }
    return { rank: analysis.rank, lexemeId, form: analysis.form };
  });
  const sortedForms = [...forms].sort((a, b) => `${a.lexemeId}|${a.form.formKey}|${a.form.tagKey}` < `${b.lexemeId}|${b.form.formKey}|${b.form.tagKey}` ? -1 : 1);
  await tx.insert(wordForms)
    .values(sortedForms.map(entry => ({ lexemeId: entry.lexemeId, form: entry.form.form, formKey: entry.form.formKey, tags: entry.form.tags, tagKey: entry.form.tagKey, source: 'llm', sourceVersion: source.version })))
    .onConflictDoNothing({ target: [wordForms.lexemeId, wordForms.formKey, wordForms.tagKey] });
  const formRows = await tx.select({ id: wordForms.id, lexemeId: wordForms.lexemeId, tagKey: wordForms.tagKey })
    .from(wordForms)
    .where(and(eq(wordForms.formKey, projected.formKey), inArray(wordForms.lexemeId, [...new Set(forms.map(entry => entry.lexemeId))])));
  const formIds = new Map(formRows.map(row => [`${row.lexemeId}|${row.tagKey}`, row.id]));

  await tx.insert(morphLookupResults).values(forms.map((entry) => {
    const wordFormId = formIds.get(`${entry.lexemeId}|${entry.form.tagKey}`);
    if (!wordFormId) {
      throw new Error('word form missing after upsert');
    }
    return { morphLookupId: lookupId, rank: entry.rank, wordFormId };
  }));
  return lexemeIds;
}

/** Insert-if-absent: never overwrites a stored translation or a tombstone (I3; R2-3 path 2). */
async function insertMissingTranslations(tx: Transaction, rows: readonly Readonly<{ lexemeId: string; language: string; text: string; version: string; llmCacheId: string }>[]): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  const sorted = [...rows].sort((a, b) => (a.lexemeId < b.lexemeId ? -1 : 1));
  await tx.insert(lexemeTranslations)
    .values(sorted.map(row => ({ lexemeId: row.lexemeId, language: row.language, shortTranslation: row.text, source: 'llm', sourceVersion: row.version, llmCacheId: row.llmCacheId })))
    .onConflictDoNothing({ target: [lexemeTranslations.lexemeId, lexemeTranslations.language] });
}

export function createDrizzleDictionaryRepository(db: Database): DictionaryRepository {
  return {
    async findLookup(formKey, provider, providerVersion, language): Promise<LookupRead> {
      const [lookup] = await db.select().from(morphLookups)
        .where(and(eq(morphLookups.formKey, formKey), eq(morphLookups.provider, provider), eq(morphLookups.providerVersion, providerVersion)))
        .limit(1);
      if (!lookup) {
        return { kind: 'missing', revision: 0 };
      }
      // A tombstone is treated as missing; it is regenerated at its revision (R2-3).
      if (lookup.invalidatedAt !== null) {
        return { kind: 'missing', revision: lookup.revision };
      }

      const rows = await db.select({
        rank: morphLookupResults.rank,
        wordFormId: wordForms.id,
        form: wordForms.form,
        formKey: wordForms.formKey,
        tags: wordForms.tags,
        lexemeId: lexemes.id,
        lemma: lexemes.lemma,
        lemmaKey: lexemes.lemmaKey,
        pos: lexemes.pos,
        discriminator: lexemes.discriminator,
        translation: lexemeTranslations.shortTranslation,
        translationRevision: lexemeTranslations.revision,
        translationInvalidatedAt: lexemeTranslations.invalidatedAt,
      })
        .from(morphLookupResults)
        .innerJoin(wordForms, eq(wordForms.id, morphLookupResults.wordFormId))
        .innerJoin(lexemes, eq(lexemes.id, wordForms.lexemeId))
        .leftJoin(lexemeTranslations, and(eq(lexemeTranslations.lexemeId, lexemes.id), eq(lexemeTranslations.language, language)))
        .where(eq(morphLookupResults.morphLookupId, lookup.id))
        .orderBy(morphLookupResults.rank);

      const analyses: StoredAnalysis[] = rows.map((row) => {
        // Data read from a JSON column is validated (AGENTS.md).
        const tags = grammaticalTagsSchema.parse(row.tags);
        const active = row.translation !== null && row.translationInvalidatedAt === null;
        return {
          rank: row.rank,
          lexeme: { id: row.lexemeId, lemma: row.lemma, lemmaKey: row.lemmaKey, pos: asPos(row.pos), discriminator: asDiscriminator(row.discriminator) },
          wordForm: { id: row.wordFormId, form: row.form, formKey: row.formKey, tags },
          translation: active ? row.translation : null,
          translationRevision: row.translationRevision ?? 0,
        };
      });
      return { kind: 'active', lookup: { id: lookup.id, formKey: lookup.formKey, isPolish: lookup.isPolish, suggestion: lookup.suggestion, analyses } };
    },

    async projectLookup(input): Promise<ProjectionOutcome> {
      const { projected } = input;
      const identity = and(eq(morphLookups.formKey, projected.formKey), eq(morphLookups.provider, input.provider), eq(morphLookups.providerVersion, input.providerVersion));
      const fields = { isPolish: projected.isPolish, suggestion: projected.suggestion, llmCacheId: input.llmCacheId };

      return db.transaction(async (tx): Promise<ProjectionOutcome> => {
        // 1. Claim the form. Only a first insert (revision 0) or the conditional
        //    regeneration of a tombstone at the same revision adopts (I1, R2-3).
        //    A concurrent claimant waits on the unique index / row lock, then
        //    sees the winner's committed row (READ COMMITTED).
        let adoptedId: string | null = null;
        if (input.revision === 0) {
          const [inserted] = await tx.insert(morphLookups)
            .values({ formKey: projected.formKey, provider: input.provider, providerVersion: input.providerVersion, ...fields })
            .onConflictDoNothing({ target: [morphLookups.formKey, morphLookups.provider, morphLookups.providerVersion] })
            .returning({ id: morphLookups.id });
          adoptedId = inserted?.id ?? null;
        }
        if (adoptedId === null) {
          const [regenerated] = await tx.update(morphLookups)
            .set({ ...fields, invalidatedAt: null, updatedAt: sql`now()` })
            .where(and(identity, sql`${morphLookups.invalidatedAt} IS NOT NULL`, eq(morphLookups.revision, input.revision)))
            .returning({ id: morphLookups.id });
          if (regenerated) {
            // The old results belonged to the invalidated analysis set.
            await tx.delete(morphLookupResults).where(eq(morphLookupResults.morphLookupId, regenerated.id));
            adoptedId = regenerated.id;
          }
        }

        if (adoptedId !== null) {
          const lexemeIds = await writeAnalyses(tx, adoptedId, projected, { version: input.providerVersion });
          const firstTranslation = new Map<string, string>();
          for (const analysis of projected.analyses) {
            const id = lexemeIds.get(lexemeKeyString(analysis.lexeme));
            if (id && !firstTranslation.has(id)) {
              firstTranslation.set(id, analysis.translation);
            }
          }
          await insertMissingTranslations(tx, [...firstTranslation].map(([lexemeId, text]) => ({ lexemeId, language: input.language, text, version: input.providerVersion, llmCacheId: input.llmCacheId })));
          return 'adopted';
        }

        // 2. Not adopted. Contribute only if the active set is the one this
        //    output's revision was generated against; otherwise it is stale.
        const [current] = await tx.select({ id: morphLookups.id, revision: morphLookups.revision, invalidatedAt: morphLookups.invalidatedAt })
          .from(morphLookups).where(identity).limit(1);
        if (!current || current.invalidatedAt !== null || current.revision !== input.revision) {
          return 'stale';
        }

        // I2: translations only, for lexemes of the adopted set (natural-key match), insert-if-absent.
        const adopted = await tx.selectDistinct({ id: lexemes.id, lemmaKey: lexemes.lemmaKey, pos: lexemes.pos, discriminator: lexemes.discriminator })
          .from(morphLookupResults)
          .innerJoin(wordForms, eq(wordForms.id, morphLookupResults.wordFormId))
          .innerJoin(lexemes, eq(lexemes.id, wordForms.lexemeId))
          .where(eq(morphLookupResults.morphLookupId, current.id));
        const adoptedIds = new Map(adopted.map(row => [lexemeKeyString({ lemmaKey: row.lemmaKey, pos: asPos(row.pos), discriminator: asDiscriminator(row.discriminator) }), row.id]));
        const contributions = new Map<string, string>();
        for (const analysis of projected.analyses) {
          const id = adoptedIds.get(lexemeKeyString(analysis.lexeme));
          if (id && !contributions.has(id)) {
            contributions.set(id, analysis.translation);
          }
        }
        await insertMissingTranslations(tx, [...contributions].map(([lexemeId, text]) => ({ lexemeId, language: input.language, text, version: input.providerVersion, llmCacheId: input.llmCacheId })));
        return 'contributed';
      }, { isolationLevel: 'read committed' });
    },

    async saveTranslations(writes) {
      let written = 0;
      // Natural order by lexeme id avoids deadlocks between concurrent refills.
      for (const write of [...writes].sort((a, b) => (a.lexemeId < b.lexemeId ? -1 : 1))) {
        // Insert if absent; replace only a tombstone of the same revision (R2-3 path 3).
        // A refill computed for an older revision, or any active row, is left alone.
        const result = await db.execute(sql`
          INSERT INTO lexeme_translations (lexeme_id, language, short_translation, source, source_version, revision, llm_cache_id)
          VALUES (${write.lexemeId}, ${write.language}, ${write.text}, 'llm', ${write.sourceVersion}, ${write.revision}, ${write.llmCacheId})
          ON CONFLICT (lexeme_id, language) DO UPDATE
            SET short_translation = excluded.short_translation, source_version = excluded.source_version,
                llm_cache_id = excluded.llm_cache_id, invalidated_at = NULL, updated_at = now()
            WHERE lexeme_translations.invalidated_at IS NOT NULL AND lexeme_translations.revision = excluded.revision
          RETURNING lexeme_id`);
        written += result.rows.length;
      }
      return written;
    },

    async findLexeme(id): Promise<StoredLexeme | null> {
      if (!UUID.test(id)) {
        return null;
      }
      const [row] = await db.select().from(lexemes).where(eq(lexemes.id, id)).limit(1);
      return row ? { id: row.id, lemma: row.lemma, lemmaKey: row.lemmaKey, pos: asPos(row.pos), discriminator: asDiscriminator(row.discriminator) } : null;
    },

    async wordFormExists(id) {
      if (!UUID.test(id)) {
        return false;
      }
      const [row] = await db.select({ id: wordForms.id }).from(wordForms).where(eq(wordForms.id, id)).limit(1);
      return row !== undefined;
    },

    async translationExists(lexemeId, language) {
      if (!UUID.test(lexemeId)) {
        return false;
      }
      const [row] = await db.select({ lexemeId: lexemeTranslations.lexemeId }).from(lexemeTranslations)
        .where(and(eq(lexemeTranslations.lexemeId, lexemeId), eq(lexemeTranslations.language, language), isNull(lexemeTranslations.invalidatedAt)))
        .limit(1);
      return row !== undefined;
    },

    async findFormReadings(wordFormId, lexemeId) {
      if (!UUID.test(wordFormId) || !UUID.test(lexemeId)) {
        return null;
      }
      const [picked] = await db.select({ id: wordForms.id, form: wordForms.form, formKey: wordForms.formKey }).from(wordForms)
        .where(and(eq(wordForms.id, wordFormId), eq(wordForms.lexemeId, lexemeId)))
        .limit(1);
      if (!picked) {
        return null;
      }
      const rows = await db.select({ tags: wordForms.tags }).from(wordForms)
        .where(and(eq(wordForms.lexemeId, lexemeId), eq(wordForms.formKey, picked.formKey)))
        .orderBy(wordForms.tagKey);
      return { ...picked, readings: rows.map(row => grammaticalTagsSchema.parse(row.tags)) };
    },

    async findTranslation(lexemeId, language) {
      if (!UUID.test(lexemeId)) {
        return { text: null, revision: 0 };
      }
      const [row] = await db.select({ text: lexemeTranslations.shortTranslation, revision: lexemeTranslations.revision, invalidatedAt: lexemeTranslations.invalidatedAt })
        .from(lexemeTranslations)
        .where(and(eq(lexemeTranslations.lexemeId, lexemeId), eq(lexemeTranslations.language, language)))
        .limit(1);
      if (!row) {
        return { text: null, revision: 0 };
      }
      return { text: row.invalidatedAt === null ? row.text : null, revision: row.revision };
    },

    async invalidateLookup(formKey, provider, providerVersion) {
      const [row] = await db.update(morphLookups)
        .set({ invalidatedAt: sql`now()`, revision: sql`${morphLookups.revision} + 1`, updatedAt: sql`now()` })
        .where(and(eq(morphLookups.formKey, formKey), eq(morphLookups.provider, provider), eq(morphLookups.providerVersion, providerVersion), isNull(morphLookups.invalidatedAt)))
        .returning({ revision: morphLookups.revision });
      return row?.revision ?? null;
    },

    async invalidateTranslation(lexemeId, language) {
      if (!UUID.test(lexemeId)) {
        return null;
      }
      const [row] = await db.update(lexemeTranslations)
        .set({ invalidatedAt: sql`now()`, revision: sql`${lexemeTranslations.revision} + 1`, updatedAt: sql`now()` })
        .where(and(eq(lexemeTranslations.lexemeId, lexemeId), eq(lexemeTranslations.language, language), isNull(lexemeTranslations.invalidatedAt)))
        .returning({ revision: lexemeTranslations.revision });
      return row?.revision ?? null;
    },
  };
}
