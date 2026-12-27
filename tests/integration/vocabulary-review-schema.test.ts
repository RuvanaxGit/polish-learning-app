import { eq, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabaseClient } from '../../server/core/db/client';
import { cards, reviewLogs } from '../../server/core/db/schema';
import { createReviewModule, Rating } from '../../server/core/modules/review/index';
import type { CardSchedule, Scheduler } from '../../server/core/modules/review/index';
import { assertOnlyFakeModelUsage, resetDatabase, resetLlmAndDictionaryTables } from '../support/reset-database';
import { requireTestDatabaseUrl } from '../support/test-database';

// Migration 0003 (Phase 4 step 4.2, D-58). Constraints are exercised with SQL,
// not Drizzle or Zod validation; the FSRS round trip uses the Drizzle schema.

const client = createDatabaseClient({ url: requireTestDatabaseUrl(), poolMax: 2 });
const db = client.db;

afterAll(async () => {
  await client.close();
});

beforeEach(async () => {
  await resetDatabase(db);
});

type PgFailure = Readonly<{ code: string; constraint: string | null }>;

async function failure(statement: SQL): Promise<PgFailure> {
  try {
    await db.execute(statement);
  }
  catch (error) {
    const pg = (error instanceof Error && 'cause' in error && error.cause ? error.cause : error) as { code?: unknown; constraint?: unknown };
    return { code: String(pg.code), constraint: typeof pg.constraint === 'string' ? pg.constraint : null };
  }
  throw new Error('statement unexpectedly succeeded');
}

const UNIQUE = '23505';
const CHECK = '23514';
const FOREIGN_KEY = '23503';
const RESTRICT = '23001';

async function one<T>(statement: SQL): Promise<T> {
  const row = (await db.execute<Record<string, unknown>>(statement)).rows[0];
  if (!row) {
    throw new Error('no row');
  }
  return row as T;
}

async function count(table: string): Promise<number> {
  return Number((await one<{ n: string }>(sql`SELECT count(*)::text AS n FROM ${sql.identifier(table)}`)).n);
}

async function appUser(email: string): Promise<string> {
  return (await one<{ id: string }>(sql`INSERT INTO "user" (name, email) VALUES ('Test', ${email}) RETURNING id`)).id;
}

async function lexeme(lemma: string): Promise<string> {
  return (await one<{ id: string }>(sql`
    INSERT INTO lexemes (lemma, lemma_key, pos, discriminator, source, source_version)
    VALUES (${lemma}, ${lemma}, 'noun', 'm2', 'llm', 'v') RETURNING id`)).id;
}

async function wordForm(lexemeId: string, form: string, tagKey: string): Promise<string> {
  return (await one<{ id: string }>(sql`
    INSERT INTO word_forms (lexeme_id, form, form_key, tags, tag_key, source, source_version)
    VALUES (${lexemeId}, ${form}, ${form}, '{}'::jsonb, ${tagKey}, 'llm', 'v') RETURNING id`)).id;
}

function lemmaItemSql(userId: string, lexemeId: string): SQL {
  return sql`
    INSERT INTO vocabulary_items (user_id, kind, lexeme_id, front_text, lemma, pos, discriminator, translation, translation_language, translation_source)
    VALUES (${userId}, 'lemma', ${lexemeId}, 'pies', 'pies', 'noun', 'm2', 'собака', 'ru', 'generated') RETURNING id`;
}

function formItemSql(userId: string, lexemeId: string, wordFormId: string, formKey = 'psa'): SQL {
  const tags = JSON.stringify([{ case: 'gen', number: 'sg' }, { case: 'acc', number: 'sg' }]);
  return sql`
    INSERT INTO vocabulary_items (user_id, kind, lexeme_id, word_form_id, front_text, lemma, pos, discriminator, form_key, form_tags, translation, translation_language, translation_source)
    VALUES (${userId}, 'form', ${lexemeId}, ${wordFormId}, ${formKey}, 'pies', 'noun', 'm2', ${formKey}, ${tags}::jsonb, 'собака', 'ru', 'edited') RETURNING id`;
}

function cardSql(userId: string, itemId: string): SQL {
  return sql`
    INSERT INTO cards (user_id, vocabulary_item_id, state, due_at, stability, difficulty, reps, lapses, learning_step, scheduler_version)
    VALUES (${userId}, ${itemId}, 0, now(), 0, 0, 0, 0, 0, 'test') RETURNING id`;
}

function logSql(userId: string, cardId: string, clientReviewId: string, cardVersion = 1): SQL {
  return sql`
    INSERT INTO review_logs (user_id, card_id, client_review_id, card_version, rating, state_before, state_after, due_before, due_after,
      stability_before, stability_after, difficulty_before, difficulty_after, learning_step_before, learning_step_after, desired_retention, reviewed_at, scheduler_version)
    VALUES (${userId}, ${cardId}, ${clientReviewId}, ${cardVersion}, 3, 0, 1, now(), now(), 0, 2.3, 0, 5.1, 0, 1, 0.9, now(), 'test') RETURNING id`;
}

const REVIEW_A = '01900000-0000-7000-8000-00000000000a';
const REVIEW_B = '01900000-0000-7000-8000-00000000000b';

/** One user with a saved lemma and form of `pies`, each with a card; the lemma card has one log. */
async function populate() {
  const userId = await appUser('a@example.com');
  const lexemeId = await lexeme('pies');
  const genitive = await wordForm(lexemeId, 'psa', 'case=gen|number=sg');
  const lemmaItem = (await one<{ id: string }>(lemmaItemSql(userId, lexemeId))).id;
  const formItem = (await one<{ id: string }>(formItemSql(userId, lexemeId, genitive))).id;
  const lemmaCard = (await one<{ id: string }>(cardSql(userId, lemmaItem))).id;
  const formCard = (await one<{ id: string }>(cardSql(userId, formItem))).id;
  await db.execute(logSql(userId, lemmaCard, REVIEW_A));
  return { userId, lexemeId, genitive, lemmaItem, formItem, lemmaCard, formCard };
}

describe('vocabulary_items', () => {
  it('stores one lemma item per user and lexeme, and one form item per spelling whatever reading is picked', async () => {
    const { userId, lexemeId } = await populate();
    const accusative = await wordForm(lexemeId, 'psa', 'case=acc|number=sg');

    expect(await failure(lemmaItemSql(userId, lexemeId))).toEqual({ code: UNIQUE, constraint: 'vocabulary_items_lemma_unique' });
    // `psa` through its other reading is the same item (D-54).
    expect(await failure(formItemSql(userId, lexemeId, accusative))).toEqual({ code: UNIQUE, constraint: 'vocabulary_items_form_unique' });

    // Another user saves the same words independently.
    const other = await appUser('b@example.com');
    await db.execute(lemmaItemSql(other, lexemeId));
    await db.execute(formItemSql(other, lexemeId, accusative));
    expect(await count('vocabulary_items')).toBe(4);
  });

  it('rejects inconsistent kinds, blank translations, malformed snapshots, and unknown enum values', async () => {
    const userId = await appUser('a@example.com');
    const lexemeId = await lexeme('pies');
    const wordFormId = await wordForm(lexemeId, 'psa', 'case=gen|number=sg');

    expect(await failure(sql`
      INSERT INTO vocabulary_items (user_id, kind, lexeme_id, front_text, lemma, pos, discriminator, form_key, translation, translation_language, translation_source)
      VALUES (${userId}, 'lemma', ${lexemeId}, 'pies', 'pies', 'noun', 'm2', 'pies', 'x', 'ru', 'generated')`)).toEqual({ code: CHECK, constraint: 'vocabulary_items_kind' });
    expect(await failure(sql`
      INSERT INTO vocabulary_items (user_id, kind, lexeme_id, word_form_id, front_text, lemma, pos, discriminator, form_key, form_tags, translation, translation_language, translation_source)
      VALUES (${userId}, 'form', ${lexemeId}, ${wordFormId}, 'psa', 'pies', 'noun', 'm2', 'psa', '{}'::jsonb, 'x', 'ru', 'generated')`)).toEqual({ code: CHECK, constraint: 'vocabulary_items_form_tags' });
    expect(await failure(sql`
      INSERT INTO vocabulary_items (user_id, kind, lexeme_id, word_form_id, front_text, lemma, pos, discriminator, form_key, form_tags, translation, translation_language, translation_source)
      VALUES (${userId}, 'form', ${lexemeId}, ${wordFormId}, 'Psa', 'pies', 'noun', 'm2', 'Psa', '[{}]'::jsonb, 'x', 'ru', 'generated')`)).toEqual({ code: CHECK, constraint: 'vocabulary_items_form_key' });
    expect(await failure(sql`
      INSERT INTO vocabulary_items (user_id, kind, lexeme_id, front_text, lemma, pos, discriminator, translation, translation_language, translation_source)
      VALUES (${userId}, 'lemma', ${lexemeId}, 'pies', 'pies', 'noun', 'm2', '   ', 'ru', 'generated')`)).toEqual({ code: CHECK, constraint: 'vocabulary_items_translation' });
    expect(await failure(sql`
      INSERT INTO vocabulary_items (user_id, kind, lexeme_id, front_text, lemma, pos, discriminator, translation, translation_language, translation_source)
      VALUES (${userId}, 'lemma', ${lexemeId}, 'pies', 'pies', 'noun', '', 'x', 'ru', 'generated')`)).toEqual({ code: CHECK, constraint: 'vocabulary_items_pos_discriminator' });
    expect(await failure(sql`
      INSERT INTO vocabulary_items (user_id, kind, lexeme_id, front_text, lemma, pos, discriminator, translation, translation_language, translation_source)
      VALUES (${userId}, 'lemma', ${lexemeId}, 'pies', 'pies', 'noun', 'm2', 'x', 'de', 'generated')`)).toEqual({ code: CHECK, constraint: 'vocabulary_items_translation_language' });
    expect(await failure(sql`
      INSERT INTO vocabulary_items (user_id, kind, lexeme_id, front_text, lemma, pos, discriminator, translation, translation_language, translation_source)
      VALUES (${userId}, 'lemma', ${lexemeId}, 'pies', 'pies', 'noun', 'm2', 'x', 'ru', 'llm')`)).toEqual({ code: CHECK, constraint: 'vocabulary_items_translation_source' });
    expect(await count('vocabulary_items')).toBe(0);
  });

  it('ties a saved form to a form of the same lexeme', async () => {
    const userId = await appUser('a@example.com');
    const pies = await lexeme('pies');
    const kot = await lexeme('kot');
    const kota = await wordForm(kot, 'kota', 'case=gen|number=sg');
    expect(await failure(formItemSql(userId, pies, kota, 'kota'))).toEqual({ code: FOREIGN_KEY, constraint: 'vocabulary_items_word_form_lexeme_fk' });
  });

  it('blocks deleting dictionary rows that saved items use', async () => {
    const { lexemeId, genitive } = await populate();
    expect(await failure(sql`DELETE FROM word_forms WHERE id = ${genitive}`)).toEqual({ code: RESTRICT, constraint: 'vocabulary_items_word_form_lexeme_fk' });
    expect((await failure(sql`DELETE FROM lexemes WHERE id = ${lexemeId}`)).code).toBe(RESTRICT);
    expect(await count('lexemes')).toBe(1);
    expect(await count('word_forms')).toBe(1);
  });
});

describe('cards and review_logs', () => {
  it('refuses a card or log that belongs to another user than its parent', async () => {
    const { userId, lemmaCard } = await populate();
    const other = await appUser('b@example.com');
    // An item of the first user that has no card yet, so only ownership can fail.
    const itemId = (await one<{ id: string }>(lemmaItemSql(userId, await lexeme('kot')))).id;
    expect(await failure(cardSql(other, itemId))).toEqual({ code: FOREIGN_KEY, constraint: 'cards_vocabulary_item_user_fk' });
    expect(await failure(logSql(other, lemmaCard, REVIEW_B, 2))).toEqual({ code: FOREIGN_KEY, constraint: 'review_logs_card_user_fk' });
  });

  it('keeps one card per item, one log per card version, and one log per client review id', async () => {
    const { userId, lemmaItem, lemmaCard, formCard } = await populate();
    expect(await failure(cardSql(userId, lemmaItem))).toEqual({ code: UNIQUE, constraint: 'cards_vocabulary_item_type_unique' });
    // A second review of the same card state, even with a new id (two tabs).
    expect(await failure(logSql(userId, lemmaCard, REVIEW_B, 1))).toEqual({ code: UNIQUE, constraint: 'review_logs_card_version_unique' });
    // The same submission id reused for another card.
    expect(await failure(logSql(userId, formCard, REVIEW_A, 1))).toEqual({ code: UNIQUE, constraint: 'review_logs_client_review_unique' });
  });

  it('client review ids are unique per user only', async () => {
    const { lexemeId } = await populate();
    const other = await appUser('b@example.com');
    const item = (await one<{ id: string }>(lemmaItemSql(other, lexemeId))).id;
    const card = (await one<{ id: string }>(cardSql(other, item))).id;
    await db.execute(logSql(other, card, REVIEW_A));
    expect(await count('review_logs')).toBe(2);
  });

  it('rejects invalid card and log values', async () => {
    const { userId } = await populate();
    // An item without a card yet, so only the CHECK under test can fail.
    const itemId = (await one<{ id: string }>(lemmaItemSql(userId, await lexeme('kot')))).id;
    expect(await failure(sql`
      INSERT INTO cards (user_id, vocabulary_item_id, state, due_at, stability, difficulty, reps, lapses, learning_step, scheduler_version)
      VALUES (${userId}, ${itemId}, 2, now(), 3, 5, 1, 0, 0, 'test')`)).toEqual({ code: CHECK, constraint: 'cards_last_review_at' });
    expect(await failure(sql`
      INSERT INTO cards (user_id, vocabulary_item_id, card_type, state, due_at, stability, difficulty, reps, lapses, learning_step, scheduler_version)
      VALUES (${userId}, ${itemId}, 'production', 0, now(), 0, 0, 0, 0, 0, 'test')`)).toEqual({ code: CHECK, constraint: 'cards_card_type' });
    expect(await failure(sql`
      INSERT INTO cards (user_id, vocabulary_item_id, state, due_at, stability, difficulty, reps, lapses, learning_step, last_review_at, scheduler_version)
      VALUES (${userId}, ${itemId}, 4, now(), 3, 5, 1, 0, 0, now(), 'test')`)).toEqual({ code: CHECK, constraint: 'cards_state' });
    expect(await failure(sql`UPDATE review_logs SET rating = 5`)).toEqual({ code: CHECK, constraint: 'review_logs_rating' });
    expect(await failure(sql`UPDATE review_logs SET state_after = 0`)).toEqual({ code: CHECK, constraint: 'review_logs_state_after' });
    expect(await failure(sql`UPDATE review_logs SET desired_retention = 0.5`)).toEqual({ code: CHECK, constraint: 'review_logs_desired_retention' });
    expect(await count('cards')).toBe(2);
  });
});

describe('cascades', () => {
  it('deleting an item deletes its card and logs, and nothing else', async () => {
    const { lemmaItem } = await populate();
    await db.execute(sql`DELETE FROM vocabulary_items WHERE id = ${lemmaItem}`);
    expect(await count('vocabulary_items')).toBe(1);
    expect(await count('cards')).toBe(1);
    expect(await count('review_logs')).toBe(0);
    expect(await count('lexemes')).toBe(1);
  });

  it('deleting a user deletes their items, cards, and logs but keeps the shared dictionary', async () => {
    const { userId } = await populate();
    await db.execute(sql`DELETE FROM "user" WHERE id = ${userId}`);
    expect(await count('vocabulary_items')).toBe(0);
    expect(await count('cards')).toBe(0);
    expect(await count('review_logs')).toBe(0);
    expect(await count('lexemes')).toBe(1);
    expect(await count('word_forms')).toBe(1);
  });
});

describe('test resets and the E2E ledger check', () => {
  async function usage(model: string): Promise<void> {
    await db.execute(sql`
      INSERT INTO llm_usage (user_id, feature, quota_bucket, model, prompt_version, status,
        estimated_tokens, estimated_cost_micro_usd, charged_tokens, charged_cost_micro_usd, created_at, finished_at)
      VALUES (NULL, 'lookup', 'lookup', ${model}, 'v', 'succeeded', 10, 10, 10, 10, now(), now())`);
  }

  it('the E2E reset empties vocabulary, cards, logs, ledger, and dictionary, and keeps users and sessions', async () => {
    const { userId } = await populate();
    await db.execute(sql`INSERT INTO session (expires_at, token, user_id) VALUES (now() + interval '1 day', 'token', ${userId})`);
    await usage('fake:gpt-6-luna');

    await resetLlmAndDictionaryTables(db);

    for (const table of ['review_logs', 'cards', 'vocabulary_items', 'llm_usage', 'lexemes', 'word_forms']) {
      expect(await count(table), table).toBe(0);
    }
    expect(await count('user')).toBe(1);
    expect(await count('session')).toBe(1);
  });

  it('the full reset empties the new tables too', async () => {
    await populate();
    await resetDatabase(db);
    for (const table of ['review_logs', 'cards', 'vocabulary_items', 'user']) {
      expect(await count(table), table).toBe(0);
    }
  });

  it('the ledger check passes on fake models only and names any other model', async () => {
    await expect(assertOnlyFakeModelUsage(db)).resolves.toBeUndefined();
    await usage('fake:gpt-6-luna');
    await expect(assertOnlyFakeModelUsage(db)).resolves.toBeUndefined();
    await usage('gpt-6-luna');
    await usage('fake-gpt');
    await expect(assertOnlyFakeModelUsage(db)).rejects.toThrow(/non-fake models: fake-gpt \(1\), gpt-6-luna \(1\)/);
  });
});

describe('FSRS persistence through the real columns (plan 5.G, repeated in step 4.2)', () => {
  let scheduler: Scheduler;

  beforeEach(async () => {
    scheduler ??= await createReviewModule({ db, clock: { now: () => new Date(0) }, settings: () => Promise.reject(new Error('unused')), content: { contentFor: async () => new Map() } }).loadScheduler();
  });

  async function readCard(cardId: string): Promise<CardSchedule> {
    const [row] = await db.select().from(cards).where(eq(cards.id, cardId));
    if (!row) {
      throw new Error('card missing');
    }
    return {
      state: row.state as CardSchedule['state'],
      dueAt: row.dueAt,
      stability: row.stability,
      difficulty: row.difficulty,
      reps: row.reps,
      lapses: row.lapses,
      learningStep: row.learningStep,
      lastReviewAt: row.lastReviewAt,
    };
  }

  it('a card read back from the database schedules exactly like the in-memory card', async () => {
    const userId = await appUser('a@example.com');
    const lexemeId = await lexeme('pies');
    const itemId = (await one<{ id: string }>(lemmaItemSql(userId, lexemeId))).id;

    // Sub-millisecond-free start; reviews on time, late, early-in-learning, and across a lapse.
    let memory = scheduler.newCard(new Date('2026-03-29T00:30:00.000Z'));
    const [inserted] = await db.insert(cards).values({ userId, vocabularyItemId: itemId, ...memory, schedulerVersion: scheduler.version }).returning({ id: cards.id });
    const cardId = inserted?.id ?? '';
    expect(await readCard(cardId)).toEqual(memory);

    const steps: readonly [Rating, number, number][] = [
      // rating, minutes after due, desired retention
      [Rating.Good, 0, 0.9],
      [Rating.Good, 7, 0.9],
      [Rating.Good, 3 * 24 * 60 + 300, 0.9],
      [Rating.Again, 45 * 24 * 60 + 13, 0.85],
      [Rating.Hard, 0, 0.85],
      [Rating.Easy, 1, 0.97],
      [Rating.Good, 0, 0.7],
    ];
    let version = 1;
    for (const [rating, lateMinutes, desiredRetention] of steps) {
      const stored = await readCard(cardId);
      expect(stored).toEqual(memory);
      const now = new Date(memory.dueAt.getTime() + lateMinutes * 60_000);
      const expected = scheduler.review({ card: memory, now, desiredRetention, rating });
      const actual = scheduler.review({ card: stored, now, desiredRetention, rating });
      expect(actual).toEqual(expected);

      await db.transaction(async (tx) => {
        await tx.update(cards).set({ ...actual.card, version: version + 1 }).where(eq(cards.id, cardId));
        await tx.insert(reviewLogs).values({
          userId,
          cardId,
          clientReviewId: `01900000-0000-7000-8000-${String(version).padStart(12, '0')}`,
          cardVersion: version,
          rating,
          stateBefore: stored.state,
          stateAfter: actual.card.state,
          dueBefore: stored.dueAt,
          dueAfter: actual.card.dueAt,
          stabilityBefore: stored.stability,
          stabilityAfter: actual.card.stability,
          difficultyBefore: stored.difficulty,
          difficultyAfter: actual.card.difficulty,
          learningStepBefore: stored.learningStep,
          learningStepAfter: actual.card.learningStep,
          desiredRetention,
          reviewedAt: actual.reviewedAt,
          schedulerVersion: scheduler.version,
        });
      });
      memory = expected.card;
      version += 1;
    }

    expect(await readCard(cardId)).toEqual(memory);
    const logs = await db.select().from(reviewLogs).where(eq(reviewLogs.cardId, cardId)).orderBy(reviewLogs.cardVersion);
    expect(logs.map(log => [log.cardVersion, log.rating, log.desiredRetention])).toEqual(steps.map(([rating, , retention], index) => [index + 1, rating, retention]));
    expect(logs.at(-1)?.stabilityAfter).toBe(memory.stability);
  });
});
