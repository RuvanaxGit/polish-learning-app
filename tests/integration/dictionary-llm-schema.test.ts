import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabaseClient } from '../../server/core/db/client';
import { normalize } from '../../server/core/shared/text';
import { paradigmToWordForms } from '../../shared/dictionary/paradigm';
import { buildTagKey } from '../../shared/dictionary/tags';
import { resetDatabase } from '../support/reset-database';
import { requireTestDatabaseUrl } from '../support/test-database';

// Migration 0002 (Phase 3 step 3.4). These tests exercise the PostgreSQL
// constraints directly with SQL, not Drizzle or Zod validation.

const client = createDatabaseClient({ url: requireTestDatabaseUrl(), poolMax: 2 });
const db = client.db;

afterAll(async () => {
  await client.close();
});

beforeEach(async () => {
  await resetDatabase(db);
});

type PgFailure = Readonly<{ code: string; constraint: string | null }>;

/** Runs a statement that must fail and returns the PostgreSQL error code and constraint. */
async function failure(statement: SQL): Promise<PgFailure> {
  try {
    await db.execute(statement);
  }
  catch (error) {
    // drizzle-orm may wrap the driver error; the pg error carries `code` and `constraint`.
    const pg = (error instanceof Error && 'cause' in error && error.cause ? error.cause : error) as { code?: unknown; constraint?: unknown };
    return { code: String(pg.code), constraint: typeof pg.constraint === 'string' ? pg.constraint : null };
  }
  throw new Error('statement unexpectedly succeeded');
}

const UNIQUE = '23505';
const CHECK = '23514';
const NOT_NULL = '23502';
const FOREIGN_KEY = '23503';

async function one<T>(statement: SQL): Promise<T> {
  const result = await db.execute<Record<string, unknown>>(statement);
  const row = result.rows[0];
  if (!row) {
    throw new Error('no row');
  }
  return row as T;
}

async function count(table: string, where: SQL = sql`true`): Promise<number> {
  const row = await one<{ n: string }>(sql`SELECT count(*)::text AS n FROM ${sql.identifier(table)} WHERE ${where}`);
  return Number(row.n);
}

async function lexeme(lemmaKey: string, pos: string, discriminator: string): Promise<string> {
  const row = await one<{ id: string }>(sql`
    INSERT INTO lexemes (lemma, lemma_key, pos, discriminator, source, source_version)
    VALUES (${lemmaKey}, ${lemmaKey}, ${pos}, ${discriminator}, 'llm', 'lookup-1-draft.2') RETURNING id`);
  return row.id;
}

async function wordForm(lexemeId: string, form: string, tagKey: string, tags: Record<string, string> = {}): Promise<string> {
  const row = await one<{ id: string }>(sql`
    INSERT INTO word_forms (lexeme_id, form, form_key, tags, tag_key, source, source_version)
    VALUES (${lexemeId}, ${form}, ${normalize(form).key}, ${JSON.stringify(tags)}::jsonb, ${tagKey}, 'llm', 'lookup-1-draft.2') RETURNING id`);
  return row.id;
}

async function appUser(email: string): Promise<string> {
  const row = await one<{ id: string }>(sql`INSERT INTO "user" (name, email) VALUES ('Test', ${email}) RETURNING id`);
  return row.id;
}

const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);

async function cacheRow(cacheKey: string): Promise<string> {
  const row = await one<{ id: string }>(sql`
    INSERT INTO llm_cache (cache_key, feature, prompt_version, model, target_language, input, output)
    VALUES (${cacheKey}, 'lookup', 'lookup-1-draft.2', 'gpt-6-luna', 'ru', '{"text":"psa"}'::jsonb, '{"analyses":[]}'::jsonb) RETURNING id`);
  return row.id;
}

describe('migration 0002: scope', () => {
  it('adds exactly the approved tables next to the existing ones', async () => {
    const result = await db.execute<{ table_name: string }>(sql`
      SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`);
    // Includes the three tables of migration 0003 (D-58), which runs after 0002 in the test database.
    expect(result.rows.map(row => row.table_name)).toEqual([
      'account', 'allowed_emails', 'cards', 'content_reports', 'lexeme_translations', 'lexemes', 'llm_cache', 'llm_usage',
      'morph_lookup_results', 'morph_lookups', 'review_logs', 'session', 'user', 'user_settings', 'verification', 'vocabulary_items', 'word_forms',
    ]);
  });

  it('puts only NOT NULL columns in unique constraints and unique indexes (NULL cannot bypass uniqueness)', async () => {
    const result = await db.execute<{ index_name: string; column_name: string }>(sql`
      SELECT i.relname AS index_name, a.attname AS column_name
      FROM pg_index x
      JOIN pg_class i ON i.oid = x.indexrelid
      JOIN pg_class t ON t.oid = x.indrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY (x.indkey)
      WHERE n.nspname = 'public' AND x.indisunique AND NOT a.attnotnull
        AND t.relname IN ('lexemes', 'word_forms', 'morph_lookups', 'morph_lookup_results', 'lexeme_translations', 'content_reports', 'llm_cache', 'llm_usage')`);
    expect(result.rows).toEqual([]);
  });
});

describe('lexemes', () => {
  it('rejects a duplicate identity (lemma_key, pos, discriminator) and allows a different discriminator', async () => {
    await lexeme('pies', 'noun', 'm2');
    expect(await failure(sql`INSERT INTO lexemes (lemma, lemma_key, pos, discriminator, source, source_version) VALUES ('Pies', 'pies', 'noun', 'm2', 'llm', 'v')`))
      .toEqual({ code: UNIQUE, constraint: 'lexemes_identity_unique' });
    await expect(lexeme('pies', 'noun', 'm1')).resolves.toBeTypeOf('string');
  });

  it('never stores a NULL discriminator: NULL is rejected and the default is \'\', so duplicates stay detectable', async () => {
    expect(await failure(sql`INSERT INTO lexemes (lemma, lemma_key, pos, discriminator, source, source_version) VALUES ('dobry', 'dobry', 'adj', NULL, 'llm', 'v')`))
      .toMatchObject({ code: NOT_NULL });
    await db.execute(sql`INSERT INTO lexemes (lemma, lemma_key, pos, source, source_version) VALUES ('dobry', 'dobry', 'adj', 'llm', 'v')`);
    expect(await failure(sql`INSERT INTO lexemes (lemma, lemma_key, pos, source, source_version) VALUES ('dobry', 'dobry', 'adj', 'llm', 'v')`))
      .toEqual({ code: UNIQUE, constraint: 'lexemes_identity_unique' });
    expect(await one<{ d: string }>(sql`SELECT discriminator AS d FROM lexemes WHERE lemma_key = 'dobry'`)).toEqual({ d: '' });
  });

  it('enforces the part-of-speech / discriminator matrix', async () => {
    for (const [pos, discriminator] of [['noun', ''], ['noun', 'impf'], ['verb', 'm1'], ['verb', ''], ['adj', 'pf'], ['phrase', 'n']] as const) {
      expect(await failure(sql`INSERT INTO lexemes (lemma, lemma_key, pos, discriminator, source, source_version) VALUES ('x', 'x', ${pos}, ${discriminator}, 'llm', 'v')`), `${pos}/${discriminator}`)
        .toEqual({ code: CHECK, constraint: 'lexemes_pos_discriminator' });
    }
    expect(await failure(sql`INSERT INTO lexemes (lemma, lemma_key, pos, source, source_version) VALUES ('x', 'x', 'adverb', 'llm', 'v')`))
      .toEqual({ code: CHECK, constraint: 'lexemes_pos' });
    for (const discriminator of ['m1', 'm2', 'm3', 'f', 'n', 'pt']) {
      await lexeme(`noun${discriminator}`, 'noun', discriminator);
    }
    for (const discriminator of ['impf', 'pf', 'biasp']) {
      await lexeme(`verb${discriminator}`, 'verb', discriminator);
    }
    expect(await count('lexemes')).toBe(9);
  });

  it('accepts only normalized keys (non-empty, NFC, lowercase, trimmed, single spaces, at most 100)', async () => {
    const bad = ['', 'Pies', 'żółw', ' pies', 'pies ', 'bać  się', 'x'.repeat(101)];
    for (const key of bad) {
      expect(await failure(sql`INSERT INTO lexemes (lemma, lemma_key, pos, discriminator, source, source_version) VALUES ('x', ${key}, 'noun', 'm2', 'llm', 'v')`), JSON.stringify(key))
        .toMatchObject({ code: CHECK });
    }
    await expect(lexeme('żółw', 'noun', 'm2')).resolves.toBeTypeOf('string');
    await expect(lexeme('bać się', 'verb', 'impf')).resolves.toBeTypeOf('string');
  });

  // ARCHITECTURE 7.3: PostgreSQL lower() and IS NFC NORMALIZED must agree with normalize() under the database collation.
  it('agrees with normalize() for Polish letters under the database collation', async () => {
    const upper = 'ĄĆĘŁŃÓŚŹŻ Kraków ŻÓŁW';
    const row = await one<{ lowered: string; nfc: boolean; nfd: boolean }>(sql`
      SELECT lower(${upper}) AS lowered, ${normalize(upper).key} IS NFC NORMALIZED AS nfc, ${'ó'} IS NFC NORMALIZED AS nfd`);
    expect(row).toEqual({ lowered: normalize(upper).key, nfc: true, nfd: false });
  });

  it('checks source, source version, and lemma length', async () => {
    expect(await failure(sql`INSERT INTO lexemes (lemma, lemma_key, pos, source, source_version) VALUES ('x', 'x', 'adv', 'gpt', 'v')`)).toEqual({ code: CHECK, constraint: 'lexemes_source' });
    expect(await failure(sql`INSERT INTO lexemes (lemma, lemma_key, pos, source, source_version) VALUES ('x', 'x', 'adv', 'llm', '')`)).toEqual({ code: CHECK, constraint: 'lexemes_source_version' });
    expect(await failure(sql`INSERT INTO lexemes (lemma, lemma_key, pos, source, source_version) VALUES ('', 'x', 'adv', 'llm', 'v')`)).toEqual({ code: CHECK, constraint: 'lexemes_lemma' });
  });
});

describe('word_forms', () => {
  it('is unique per (lexeme, form_key, tag_key) and allows the same form with other tags', async () => {
    const pies = await lexeme('pies', 'noun', 'm2');
    await wordForm(pies, 'psa', 'case=gen|number=sg|gender=m2');
    await wordForm(pies, 'psa', 'case=acc|number=sg|gender=m2');
    expect(await failure(sql`INSERT INTO word_forms (lexeme_id, form, form_key, tags, tag_key, source, source_version)
      VALUES (${pies}, 'Psa', 'psa', '{}'::jsonb, 'case=gen|number=sg|gender=m2', 'llm', 'v')`))
      .toEqual({ code: UNIQUE, constraint: 'word_forms_identity_unique' });
  });

  it('accepts every canonical tag key produced by the paradigm mapper (and an empty key)', async () => {
    const pojsc = await lexeme('pójść', 'verb', 'pf');
    const forms = paradigmToWordForms({ pos: 'verb', discriminator: 'pf' }, {
      kind: 'verb',
      infinitive: ['pójść'],
      nonPast: { sg1: ['pójdę'], sg2: ['pójdziesz'], sg3: ['pójdzie'], pl1: ['pójdziemy'], pl2: ['pójdziecie'], pl3: ['pójdą'] },
      past: {
        sg1m: ['poszedłem'], sg1f: ['poszłam'], sg2m: ['poszedłeś'], sg2f: ['poszłaś'], sg3m: ['poszedł'], sg3f: ['poszła'], sg3n: ['poszło'],
        pl1vir: ['poszliśmy'], pl1nonvir: ['poszłyśmy'], pl2vir: ['poszliście'], pl2nonvir: ['poszłyście'], pl3vir: ['poszli'], pl3nonvir: ['poszły'],
      },
      imperative: { sg2: ['pójdź'], pl1: ['pójdźmy'], pl2: ['pójdźcie'] },
    });
    for (const entry of forms) {
      const tags = Object.fromEntries(Object.entries(entry.tags).filter((pair): pair is [string, string] => pair[1] !== null));
      await wordForm(pojsc, entry.form, buildTagKey(entry.tags), tags);
    }
    expect(await count('word_forms')).toBe(forms.length);
    const adverb = await lexeme('tutaj', 'adv', '');
    await expect(wordForm(adverb, 'tutaj', '')).resolves.toBeTypeOf('string');
  });

  it('rejects malformed tag keys, non-object tags, and unnormalized form keys', async () => {
    const pies = await lexeme('pies', 'noun', 'm2');
    for (const tagKey of ['case=Gen', 'foo=bar', 'case=gen|', '|case=gen', 'case:gen', 'case=gen number=sg']) {
      expect(await failure(sql`INSERT INTO word_forms (lexeme_id, form, form_key, tags, tag_key, source, source_version)
        VALUES (${pies}, 'psa', 'psa', '{}'::jsonb, ${tagKey}, 'llm', 'v')`), tagKey).toEqual({ code: CHECK, constraint: 'word_forms_tag_key' });
    }
    expect(await failure(sql`INSERT INTO word_forms (lexeme_id, form, form_key, tags, tag_key, source, source_version)
      VALUES (${pies}, 'psa', 'psa', '["case"]'::jsonb, '', 'llm', 'v')`)).toEqual({ code: CHECK, constraint: 'word_forms_tags_object' });
    expect(await failure(sql`INSERT INTO word_forms (lexeme_id, form, form_key, tags, tag_key, source, source_version)
      VALUES (${pies}, 'Psa', 'Psa', '{}'::jsonb, '', 'llm', 'v')`)).toEqual({ code: CHECK, constraint: 'word_forms_form_key' });
  });

  it('requires an existing lexeme and provides the (id, lexeme_id) target for Phase 4', async () => {
    expect(await failure(sql`INSERT INTO word_forms (lexeme_id, form, form_key, tags, tag_key, source, source_version)
      VALUES (uuidv7(), 'psa', 'psa', '{}'::jsonb, '', 'llm', 'v')`)).toEqual({ code: FOREIGN_KEY, constraint: 'word_forms_lexeme_id_lexemes_id_fk' });
    expect(await count('pg_constraint', sql`conname = 'word_forms_id_lexeme_unique' AND contype = 'u'`)).toBe(1);
  });
});

describe('morph_lookups and morph_lookup_results', () => {
  async function morphLookup(formKey: string, cacheId: string | null = null): Promise<string> {
    const row = await one<{ id: string }>(sql`
      INSERT INTO morph_lookups (form_key, provider, provider_version, is_polish, llm_cache_id)
      VALUES (${formKey}, 'llm', 'lookup-1-draft.2', true, ${cacheId}) RETURNING id`);
    return row.id;
  }

  it('keeps ranks 0..15, one result per rank, and each word form once per lookup', async () => {
    const pies = await lexeme('pies', 'noun', 'm2');
    const gen = await wordForm(pies, 'psa', 'case=gen|number=sg|gender=m2');
    const acc = await wordForm(pies, 'psa', 'case=acc|number=sg|gender=m2');
    const lookup = await morphLookup('psa');
    await db.execute(sql`INSERT INTO morph_lookup_results (morph_lookup_id, rank, word_form_id) VALUES (${lookup}, 0, ${gen}), (${lookup}, 15, ${acc})`);
    expect(await failure(sql`INSERT INTO morph_lookup_results VALUES (${lookup}, 16, ${gen})`)).toEqual({ code: CHECK, constraint: 'morph_lookup_results_rank' });
    expect(await failure(sql`INSERT INTO morph_lookup_results VALUES (${lookup}, -1, ${gen})`)).toEqual({ code: CHECK, constraint: 'morph_lookup_results_rank' });
    expect(await failure(sql`INSERT INTO morph_lookup_results VALUES (${lookup}, 0, ${acc})`)).toEqual({ code: UNIQUE, constraint: 'morph_lookup_results_pk' });
    expect(await failure(sql`INSERT INTO morph_lookup_results VALUES (${lookup}, 1, ${gen})`)).toEqual({ code: UNIQUE, constraint: 'morph_lookup_results_word_form_unique' });
  });

  // R2-3 lifecycle: one row per identity; invalidation is a tombstone on the same row, never a second row.
  it('has one row per (form_key, provider, version) even when invalidated; re-projection is a conditional update that wins once', async () => {
    const lookup = await morphLookup('psa');
    await db.execute(sql`UPDATE morph_lookups SET invalidated_at = now(), revision = revision + 1 WHERE id = ${lookup}`);
    expect(await failure(sql`INSERT INTO morph_lookups (form_key, provider, provider_version, is_polish) VALUES ('psa', 'llm', 'lookup-1-draft.2', true)`))
      .toEqual({ code: UNIQUE, constraint: 'morph_lookups_identity_unique' });

    const reproject = sql`UPDATE morph_lookups SET invalidated_at = NULL, updated_at = now() WHERE id = ${lookup} AND invalidated_at IS NOT NULL AND revision = 1 RETURNING id`;
    expect((await db.execute(reproject)).rows).toHaveLength(1);
    expect((await db.execute(reproject)).rows).toHaveLength(0);
    expect(await one(sql`SELECT revision, invalidated_at FROM morph_lookups WHERE id = ${lookup}`)).toEqual({ revision: 1, invalidated_at: null });
    // A different provider version is a separate identity.
    await db.execute(sql`INSERT INTO morph_lookups (form_key, provider, provider_version, is_polish) VALUES ('psa', 'llm', 'lookup-1-draft.3', true)`);
    expect(await failure(sql`UPDATE morph_lookups SET revision = -1 WHERE id = ${lookup}`)).toEqual({ code: CHECK, constraint: 'morph_lookups_revision' });
  });

  it('cascades from lookups and word forms, and detaches (SET NULL) from deleted cache rows', async () => {
    const pies = await lexeme('pies', 'noun', 'm2');
    const gen = await wordForm(pies, 'psa', 'case=gen|number=sg|gender=m2');
    const cache = await cacheRow(KEY_A);
    const lookup = await morphLookup('psa', cache);
    await db.execute(sql`INSERT INTO morph_lookup_results VALUES (${lookup}, 0, ${gen})`);

    await db.execute(sql`DELETE FROM llm_cache WHERE id = ${cache}`);
    expect(await one(sql`SELECT llm_cache_id FROM morph_lookups WHERE id = ${lookup}`)).toEqual({ llm_cache_id: null });

    await db.execute(sql`DELETE FROM word_forms WHERE id = ${gen}`);
    expect(await count('morph_lookup_results')).toBe(0);
    await db.execute(sql`INSERT INTO morph_lookup_results VALUES (${lookup}, 0, ${await wordForm(pies, 'psa', 'case=gen|number=sg|gender=m2')})`);
    await db.execute(sql`DELETE FROM morph_lookups WHERE id = ${lookup}`);
    expect(await count('morph_lookup_results')).toBe(0);
  });
});

describe('lexeme_translations', () => {
  const REFILL = (lexemeId: string, text: string, revision: number) => sql`
    INSERT INTO lexeme_translations (lexeme_id, language, short_translation, source, source_version, revision)
    VALUES (${lexemeId}, 'ru', ${text}, 'llm', 'short-translation-1-draft.1', ${revision})
    ON CONFLICT (lexeme_id, language) DO UPDATE
      SET short_translation = excluded.short_translation, source_version = excluded.source_version, invalidated_at = NULL, updated_at = now()
      WHERE lexeme_translations.invalidated_at IS NOT NULL AND lexeme_translations.revision = excluded.revision
    RETURNING short_translation`;
  const INSERT_IF_ABSENT = (lexemeId: string, text: string) => sql`
    INSERT INTO lexeme_translations (lexeme_id, language, short_translation, source, source_version)
    VALUES (${lexemeId}, 'ru', ${text}, 'llm', 'lookup-1-draft.2')
    ON CONFLICT (lexeme_id, language) DO NOTHING`;

  async function text(lexemeId: string): Promise<{ short_translation: string; revision: number; invalidated: boolean }> {
    return one(sql`SELECT short_translation, revision, invalidated_at IS NOT NULL AS invalidated FROM lexeme_translations WHERE lexeme_id = ${lexemeId} AND language = 'ru'`);
  }

  // R2-3: tombstone + revision. History is not kept in this table; the row is replaced in place, exactly once.
  it('follows the tombstone lifecycle: no revival from old lookups, one replacement per revision', async () => {
    const pies = await lexeme('pies', 'noun', 'm2');
    await db.execute(INSERT_IF_ABSENT(pies, 'кошка'));
    expect(await failure(sql`INSERT INTO lexeme_translations (lexeme_id, language, short_translation, source, source_version) VALUES (${pies}, 'ru', 'x', 'llm', 'v')`))
      .toEqual({ code: UNIQUE, constraint: 'lexeme_translations_pk' });

    // An active row is never overwritten by a refill.
    expect((await db.execute(REFILL(pies, 'собака', 0))).rows).toHaveLength(0);
    expect(await text(pies)).toEqual({ short_translation: 'кошка', revision: 0, invalidated: false });

    // Operator invalidation: tombstone on the same row.
    await db.execute(sql`UPDATE lexeme_translations SET invalidated_at = now(), revision = revision + 1 WHERE lexeme_id = ${pies} AND language = 'ru'`);
    // A projection from an old cached lookup cannot revive the bad text.
    await db.execute(INSERT_IF_ABSENT(pies, 'кошка'));
    expect(await text(pies)).toEqual({ short_translation: 'кошка', revision: 1, invalidated: true });
    // A refill computed for an older revision is ignored.
    expect((await db.execute(REFILL(pies, 'старое', 0))).rows).toHaveLength(0);
    // The fresh refill for the current revision replaces the tombstone, once.
    expect((await db.execute(REFILL(pies, 'собака', 1))).rows).toEqual([{ short_translation: 'собака' }]);
    expect((await db.execute(REFILL(pies, 'пёс', 1))).rows).toHaveLength(0);
    expect(await text(pies)).toEqual({ short_translation: 'собака', revision: 1, invalidated: false });
  });

  it('checks language and length, cascades from lexemes, and detaches from deleted cache rows', async () => {
    const pies = await lexeme('pies', 'noun', 'm2');
    expect(await failure(sql`INSERT INTO lexeme_translations (lexeme_id, language, short_translation, source, source_version) VALUES (${pies}, 'de', 'Hund', 'llm', 'v')`))
      .toEqual({ code: CHECK, constraint: 'lexeme_translations_language' });
    for (const value of ['', 'x'.repeat(301)]) {
      expect(await failure(sql`INSERT INTO lexeme_translations (lexeme_id, language, short_translation, source, source_version) VALUES (${pies}, 'en', ${value}, 'llm', 'v')`))
        .toEqual({ code: CHECK, constraint: 'lexeme_translations_text' });
    }
    const cache = await cacheRow(KEY_A);
    await db.execute(sql`INSERT INTO lexeme_translations (lexeme_id, language, short_translation, source, source_version, llm_cache_id) VALUES (${pies}, 'uk', 'собака', 'llm', 'v', ${cache})`);
    await db.execute(sql`DELETE FROM llm_cache WHERE id = ${cache}`);
    expect(await one(sql`SELECT llm_cache_id FROM lexeme_translations WHERE lexeme_id = ${pies}`)).toEqual({ llm_cache_id: null });
    await wordForm(pies, 'psa', 'case=gen|number=sg|gender=m2');
    await db.execute(sql`DELETE FROM lexemes WHERE id = ${pies}`);
    expect(await count('lexeme_translations')).toBe(0);
    expect(await count('word_forms')).toBe(0);
  });
});

describe('llm_cache', () => {
  // ARCHITECTURE 7.6: invalidated rows are kept as history; one active row per key.
  it('allows one active row per key, keeps invalidated rows, and accepts a replacement after invalidation', async () => {
    const first = await cacheRow(KEY_A);
    expect(await failure(sql`INSERT INTO llm_cache (cache_key, feature, prompt_version, model, input, output) VALUES (${KEY_A}, 'lookup', 'v', 'm', '{}', '{}')`))
      .toEqual({ code: UNIQUE, constraint: 'llm_cache_active_key_unique' });
    await db.execute(sql`UPDATE llm_cache SET invalidated_at = now() WHERE id = ${first}`);
    const second = await cacheRow(KEY_A);
    await db.execute(sql`UPDATE llm_cache SET invalidated_at = now() WHERE id = ${second}`);
    await cacheRow(KEY_A);
    expect(await count('llm_cache', sql`cache_key = ${KEY_A}`)).toBe(3);
    expect(await count('llm_cache', sql`cache_key = ${KEY_A} AND invalidated_at IS NULL`)).toBe(1);
    // Re-activating an old row while another is active is rejected.
    expect(await failure(sql`UPDATE llm_cache SET invalidated_at = NULL WHERE id = ${first}`)).toEqual({ code: UNIQUE, constraint: 'llm_cache_active_key_unique' });
    await cacheRow(KEY_B);
  });

  it('checks key format, feature, target language, and is_negative default', async () => {
    for (const key of ['ABC', 'a'.repeat(63), 'A'.repeat(64), 'g'.repeat(64)]) {
      expect(await failure(sql`INSERT INTO llm_cache (cache_key, feature, prompt_version, model, input, output) VALUES (${key}, 'lookup', 'v', 'm', '{}', '{}')`), key)
        .toEqual({ code: CHECK, constraint: 'llm_cache_key_sha256' });
    }
    expect(await failure(sql`INSERT INTO llm_cache (cache_key, feature, prompt_version, model, input, output) VALUES (${KEY_A}, 'chat', 'v', 'm', '{}', '{}')`))
      .toEqual({ code: CHECK, constraint: 'llm_cache_feature' });
    expect(await failure(sql`INSERT INTO llm_cache (cache_key, feature, prompt_version, model, target_language, input, output) VALUES (${KEY_A}, 'details', 'v', 'm', 'pl', '{}', '{}')`))
      .toEqual({ code: CHECK, constraint: 'llm_cache_target_language' });
    const id = await cacheRow(KEY_A);
    expect(await one(sql`SELECT is_negative FROM llm_cache WHERE id = ${id}`)).toEqual({ is_negative: false });
  });
});

describe('llm_usage', () => {
  const T0 = '2026-11-20T23:59:59.999Z';
  const T1 = '2026-11-21T00:00:01.000Z';

  function usage(values: Readonly<{
    status: string;
    estimatedTokens?: number;
    estimatedCost?: number;
    chargedTokens?: number;
    chargedCost?: number;
    finishedAt?: string | null;
    userId?: string | null;
    createdAt?: string | null;
  }>): SQL {
    const estimatedTokens = values.estimatedTokens ?? 5000;
    const estimatedCost = values.estimatedCost ?? 21_000;
    return sql`
      INSERT INTO llm_usage (user_id, feature, quota_bucket, model, prompt_version, status,
        estimated_tokens, estimated_cost_micro_usd, charged_tokens, charged_cost_micro_usd, created_at, finished_at)
      VALUES (${values.userId ?? null}, 'details', 'details', 'gpt-6.1-terra', 'details-2-verb-draft.2', ${values.status},
        ${estimatedTokens}, ${estimatedCost}, ${values.chargedTokens ?? estimatedTokens}, ${values.chargedCost ?? estimatedCost},
        ${values.createdAt === undefined ? T0 : values.createdAt}::timestamptz, ${values.finishedAt === undefined ? T1 : values.finishedAt}::timestamptz)
      RETURNING id`;
  }

  it('accepts each of the nine statuses with the counting rules of ARCHITECTURE 9.2.1, and nothing else', async () => {
    await db.execute(usage({ status: 'reserved', finishedAt: null }));
    await db.execute(usage({ status: 'abandoned' }));
    await db.execute(usage({ status: 'succeeded', chargedTokens: 1517, chargedCost: 4500 }));
    // Actual cost above the estimate is recorded as is (ARCHITECTURE 9.2.1 "Overshoot").
    await db.execute(usage({ status: 'succeeded', chargedTokens: 6000, chargedCost: 30_000 }));
    await db.execute(usage({ status: 'failed' }));
    await db.execute(usage({ status: 'failed', chargedTokens: 0, chargedCost: 0 }));
    for (const status of ['cache_hit', 'deduplicated', 'refused_quota', 'refused_budget', 'refused_disabled']) {
      await db.execute(usage({ status, chargedTokens: 0, chargedCost: 0 }));
    }
    expect(await count('llm_usage')).toBe(11);
    expect(await failure(usage({ status: 'pending' }))).toEqual({ code: CHECK, constraint: 'llm_usage_status' });
  });

  it('charges reserved and abandoned rows exactly at the estimate (plan P-3)', async () => {
    expect(await failure(usage({ status: 'reserved', finishedAt: null, chargedTokens: 100 }))).toEqual({ code: CHECK, constraint: 'llm_usage_unsettled_charged_estimate' });
    expect(await failure(usage({ status: 'abandoned', chargedCost: 0 }))).toEqual({ code: CHECK, constraint: 'llm_usage_unsettled_charged_estimate' });
  });

  it('charges nothing for rows that never reached the provider', async () => {
    for (const status of ['cache_hit', 'deduplicated', 'refused_quota', 'refused_budget', 'refused_disabled']) {
      expect(await failure(usage({ status })), status).toEqual({ code: CHECK, constraint: 'llm_usage_uncounted_zero' });
    }
  });

  it('only an in-flight reservation is unfinished; finishing never precedes creation', async () => {
    expect(await failure(usage({ status: 'reserved' }))).toEqual({ code: CHECK, constraint: 'llm_usage_finished' });
    expect(await failure(usage({ status: 'succeeded', finishedAt: null }))).toEqual({ code: CHECK, constraint: 'llm_usage_finished' });
    expect(await failure(usage({ status: 'succeeded', finishedAt: '2026-11-20T23:00:00Z' }))).toEqual({ code: CHECK, constraint: 'llm_usage_finished_after_created' });
  });

  it('supports settlement: reserved → succeeded with actual usage, as one update', async () => {
    const { id } = await one<{ id: string }>(usage({ status: 'reserved', finishedAt: null }));
    await db.execute(sql`UPDATE llm_usage SET status = 'succeeded', charged_tokens = 1517, charged_cost_micro_usd = 4500,
      input_tokens = 762, cached_input_tokens = 0, output_tokens = 755, latency_ms = 11404, finished_at = ${T1}::timestamptz
      WHERE id = ${id} AND status = 'reserved'`);
    expect(await one(sql`SELECT status, estimated_tokens, charged_tokens FROM llm_usage WHERE id = ${id}`)).toEqual({ status: 'succeeded', estimated_tokens: 5000, charged_tokens: 1517 });
    // Settling without finishing is impossible.
    const other = await one<{ id: string }>(usage({ status: 'reserved', finishedAt: null }));
    expect(await failure(sql`UPDATE llm_usage SET status = 'failed' WHERE id = ${other.id}`)).toEqual({ code: CHECK, constraint: 'llm_usage_finished' });
  });

  it('requires created_at from the Clock (no database default) and rejects negative or inconsistent token counts', async () => {
    expect(await failure(usage({ status: 'succeeded', createdAt: null }))).toMatchObject({ code: NOT_NULL });
    expect(await failure(usage({ status: 'succeeded', chargedTokens: -1 }))).toEqual({ code: CHECK, constraint: 'llm_usage_non_negative' });
    const { id } = await one<{ id: string }>(usage({ status: 'succeeded' }));
    expect(await failure(sql`UPDATE llm_usage SET input_tokens = 10, cached_input_tokens = 11 WHERE id = ${id}`)).toEqual({ code: CHECK, constraint: 'llm_usage_cached_within_input' });
    expect(await failure(sql`UPDATE llm_usage SET cache_key = 'nope' WHERE id = ${id}`)).toEqual({ code: CHECK, constraint: 'llm_usage_cache_key_sha256' });
    await db.execute(sql`UPDATE llm_usage SET cache_key = ${KEY_A} WHERE id = ${id}`);
  });

  it('keeps usage rows when their user is deleted (user_id becomes NULL) and allows system rows', async () => {
    const userId = await appUser('usage@example.com');
    await db.execute(usage({ status: 'succeeded', userId }));
    await db.execute(usage({ status: 'succeeded', userId: null }));
    await db.execute(sql`DELETE FROM "user" WHERE id = ${userId}`);
    expect(await count('llm_usage')).toBe(2);
    expect(await count('llm_usage', sql`user_id IS NULL`)).toBe(2);
    expect(await failure(usage({ status: 'succeeded', userId: '00000000-0000-7000-8000-000000000000' }))).toEqual({ code: FOREIGN_KEY, constraint: 'llm_usage_user_id_user_id_fk' });
  });

  it('has the per-user, global, and partial in-flight indexes the reservation queries need', async () => {
    const result = await db.execute<{ indexname: string; indexdef: string }>(sql`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'llm_usage' ORDER BY indexname`);
    const byName = Object.fromEntries(result.rows.map(row => [row.indexname, row.indexdef]));
    expect(byName.llm_usage_user_created_idx).toContain('(user_id, created_at)');
    expect(byName.llm_usage_created_idx).toContain('(created_at)');
    expect(byName.llm_usage_reserved_created_idx).toContain('WHERE (status = \'reserved\'::text)');
  });
});

describe('content_reports', () => {
  async function report(userId: string, status = 'open'): Promise<string> {
    const row = await one<{ id: string }>(sql`INSERT INTO content_reports (user_id, target_type, target_id, reason, status) VALUES (${userId}, 'lexeme', 'lexeme-1', 'wrong gender', ${status}) RETURNING id`);
    return row.id;
  }

  it('allows one open report per user and target, and a new one after it is resolved', async () => {
    const userId = await appUser('report@example.com');
    const first = await report(userId);
    expect(await failure(sql`INSERT INTO content_reports (user_id, target_type, target_id) VALUES (${userId}, 'lexeme', 'lexeme-1')`))
      .toEqual({ code: UNIQUE, constraint: 'content_reports_open_unique' });
    await db.execute(sql`UPDATE content_reports SET status = 'resolved' WHERE id = ${first}`);
    await report(userId);
    await report(userId, 'dismissed');
    const other = await appUser('other@example.com');
    await report(other);
    expect(await count('content_reports')).toBe(4);
  });

  it('checks target type, status, and reason length, and is deleted with the user', async () => {
    const userId = await appUser('report2@example.com');
    expect(await failure(sql`INSERT INTO content_reports (user_id, target_type, target_id) VALUES (${userId}, 'card', 'x')`)).toEqual({ code: CHECK, constraint: 'content_reports_target_type' });
    expect(await failure(sql`INSERT INTO content_reports (user_id, target_type, target_id, status) VALUES (${userId}, 'details', 'x', 'closed')`)).toEqual({ code: CHECK, constraint: 'content_reports_status' });
    expect(await failure(sql`INSERT INTO content_reports (user_id, target_type, target_id, reason) VALUES (${userId}, 'details', 'x', ${'r'.repeat(501)})`)).toEqual({ code: CHECK, constraint: 'content_reports_reason' });
    await report(userId);
    await db.execute(sql`DELETE FROM "user" WHERE id = ${userId}`);
    expect(await count('content_reports')).toBe(0);
  });
});
