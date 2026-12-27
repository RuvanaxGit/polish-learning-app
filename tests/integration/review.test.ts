import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabaseClient } from '../../server/core/db/client';
import { createDictionaryModule } from '../../server/core/modules/dictionary/index';
import { createLlmModule } from '../../server/core/modules/llm/index';
import type { LlmProvider, ProviderRequest, ProviderResult } from '../../server/core/modules/llm/index';
import { CardState, createReviewModule, Rating } from '../../server/core/modules/review/index';
import type { AnswerReviewInput } from '../../server/core/modules/review/index';
import { createCardContentReader, createVocabularyModule } from '../../server/core/modules/vocabulary/index';
import { NotFoundError } from '../../server/core/shared/errors';
import { createFixedClock } from '../support/fixed-clock';
import { resetDatabase } from '../support/reset-database';
import { requireTestDatabaseUrl } from '../support/test-database';

// Review engine on PostgreSQL (Phase 4 step 4.5; D-55, D-57, D-60, D-62,
// AC-3, AC-6). Concurrency runs on real connections: a deadlock would surface
// as a PostgreSQL error after deadlock_timeout, never as a hang.

const client = createDatabaseClient({ url: requireTestDatabaseUrl(), poolMax: 10 });
const db = client.db;

afterAll(async () => {
  await client.close();
});

const START = '2026-12-21T10:00:00.000Z';
const clock = createFixedClock(START);
const settings = { effectiveTimezone: 'Europe/Warsaw', dailyNewLimit: 20, desiredRetention: 0.9 };

beforeEach(async () => {
  await resetDatabase(db);
  clock.set(START);
  Object.assign(settings, { effectiveTimezone: 'Europe/Warsaw', dailyNewLimit: 20, desiredRetention: 0.9 });
});

const review = createReviewModule({ db, clock, settings: async () => ({ ...settings }), content: createCardContentReader(db) });
const noCallsProvider: LlmProvider = {
  id: 'no-calls',
  async complete<T>(_request: ProviderRequest<T>): Promise<ProviderResult<T>> {
    throw new Error('review must not call the LLM');
  },
};
const llm = createLlmModule({
  db,
  config: { provider: 'openai', apiKey: 'unused-in-tests', models: { fast: 'gpt-6-luna', detail: 'gpt-6.1-terra' }, enabled: true, limits: { requestsPerDay: { lookup: 1, details: 1 }, tokensPerDay: 1, dailyBudgetMicroUsd: 1, monthlyBudgetMicroUsd: 1 } },
  clock,
  provider: noCallsProvider,
  log: () => {},
});
const vocabulary = createVocabularyModule({ db, dictionary: createDictionaryModule({ db, llm }), cards: review.cards, history: review.listItemReviews, clock });

const MINUTE = 60_000;
const DAY = 86_400_000;
let reviewIdCounter = 0;

function reviewId(): string {
  reviewIdCounter += 1;
  return `01900000-0000-7000-8000-${reviewIdCounter.toString(16).padStart(12, '0')}`;
}

async function one<T>(statement: ReturnType<typeof sql>): Promise<T> {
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

/** Saves lemma items in this order (one per word); returns item and card ids by word. */
async function saveWords(userId: string, words: readonly string[]) {
  const saved: Record<string, { itemId: string; cardId: string }> = {};
  for (const word of words) {
    const lexemeId = (await one<{ id: string }>(sql`
      INSERT INTO lexemes (lemma, lemma_key, pos, discriminator, source, source_version) VALUES (${word}, ${word}, 'noun', 'm2', 'llm', 'v') RETURNING id`)).id;
    const [entry] = (await vocabulary.saveVocabulary({ userId, currentLanguage: 'ru', lexemeId, wordFormId: null, mode: 'lemma', translation: `t-${word}`, translationLanguage: 'ru', sourceQuery: null })).items;
    saved[word] = { itemId: entry!.item.id, cardId: entry!.item.card.id };
  }
  return saved;
}

/** Puts a card into a reviewed state directly (scheduling fields are realistic, not library output). */
async function setCard(cardId: string, state: 1 | 2 | 3, dueAt: Date, version = 1): Promise<void> {
  const lastReview = new Date(dueAt.getTime() - (state === CardState.Review ? 5 * DAY : 10 * MINUTE));
  await db.execute(sql`
    UPDATE cards SET state = ${state}, due_at = ${dueAt}, stability = 4.5, difficulty = 5.5, reps = 3, lapses = ${state === 3 ? 1 : 0},
      learning_step = 0, last_review_at = ${lastReview}, version = ${version} WHERE id = ${cardId}`);
}

function answer(userId: string, cardId: string, overrides: Partial<AnswerReviewInput> = {}): AnswerReviewInput {
  return { userId, clientReviewId: reviewId(), cardId, expectedVersion: 1, rating: Rating.Good, durationMs: 1_500, ...overrides };
}

async function cardRow(cardId: string) {
  return one<Record<string, unknown>>(sql`SELECT * FROM cards WHERE id = ${cardId}`);
}

describe('queue', () => {
  it('orders due learning, due review, then new cards, with content, previews, and active counts (AC-6)', async () => {
    const userId = await appUser('a@example.com');
    const now = clock.now();
    const words = await saveWords(userId, ['nowy1', 'nowy2', 'nowy3', 'powt', 'uczy', 'pozniej', 'jutro', 'arch', 'archnowy']);
    await setCard(words.powt!.cardId, 2, new Date(now.getTime() - DAY));
    await setCard(words.uczy!.cardId, 1, new Date(now.getTime() - MINUTE));
    await setCard(words.pozniej!.cardId, 3, new Date(now.getTime() + 10 * MINUTE));
    await setCard(words.jutro!.cardId, 2, new Date(now.getTime() + DAY));
    await setCard(words.arch!.cardId, 1, new Date(now.getTime() - MINUTE));
    await vocabulary.archiveVocabularyItem(userId, words.arch!.itemId);
    await vocabulary.archiveVocabularyItem(userId, words.archnowy!.itemId);
    settings.dailyNewLimit = 2;

    const queue = await review.getReviewQueue(userId, 10);
    expect(queue.cards.map(card => card.content.frontText)).toEqual(['uczy', 'powt', 'nowy1', 'nowy2']);
    expect(queue.counts).toEqual({ due: 1, learning: 2, newRemaining: 2 });
    expect(queue.nextDueAt?.toISOString()).toBe(new Date(now.getTime() + 10 * MINUTE).toISOString());
    expect(queue.now.toISOString()).toBe(START);

    const first = queue.cards[2]!;
    expect(first).toMatchObject({ state: CardState.New, version: 1, content: { kind: 'lemma', frontText: 'nowy1', lemma: 'nowy1', translation: 't-nowy1', translationLanguage: 'ru', formTags: null, note: null } });
    const scheduler = await review.loadScheduler();
    const expected = scheduler.preview({ card: { state: CardState.New, dueAt: now, stability: 0, difficulty: 0, reps: 0, lapses: 0, learningStep: 0, lastReviewAt: null }, now, desiredRetention: 0.9 });
    expect(first.previews).toEqual([Rating.Again, Rating.Hard, Rating.Good, Rating.Easy].map(rating => ({ rating, dueAt: expected[rating].card.dueAt, state: expected[rating].card.state })));

    const countsOnly = await review.getReviewQueue(userId, 0);
    expect([countsOnly.cards, countsOnly.counts]).toEqual([[], queue.counts]);
    expect(await review.getReviewQueue(userId, 2).then(q => q.cards.map(card => card.content.frontText))).toEqual(['uczy', 'powt']);
    await expect(review.getReviewQueue(userId, 51)).rejects.toMatchObject({ code: 'validation_failed' });
  });
});

describe('answering', () => {
  it('schedules exactly as previewed, bumps the version, appends the log, and returns the next queue', async () => {
    const userId = await appUser('a@example.com');
    const words = await saveWords(userId, ['pies', 'kot']);
    const queue = await review.getReviewQueue(userId);
    const good = queue.cards[0]!.previews.find(preview => preview.rating === Rating.Good)!;

    const result = await review.answerReview(answer(userId, words.pies!.cardId));
    expect(result.review).toEqual({ cardId: words.pies!.cardId, rating: Rating.Good, reviewedVersion: 1, stateAfter: good.state, dueAfter: good.dueAt, reviewedAt: clock.now(), replayed: false });
    const card = await cardRow(words.pies!.cardId);
    expect(card).toMatchObject({ version: 2, state: good.state, reps: 1 });
    expect(new Date(String(card.due_at)).toISOString()).toBe(good.dueAt.toISOString());
    const log = await one<Record<string, unknown>>(sql`SELECT * FROM review_logs`);
    expect(log).toMatchObject({ card_version: 1, rating: 3, state_before: 0, state_after: good.state, learning_step_before: 0, desired_retention: '0.90', duration_ms: 1_500 });
    expect(result.queue?.cards.map(entry => entry.content.frontText)).toEqual(['kot']);
    expect(result.queue?.counts.newRemaining).toBe(19);
  });

  it('replays an identical submission, also in parallel, after later reviews, and after archiving (D-55)', async () => {
    const userId = await appUser('a@example.com');
    const words = await saveWords(userId, ['pies']);
    const submission = answer(userId, words.pies!.cardId, { rating: Rating.Again });

    const [a, b] = await Promise.all([review.answerReview(submission), review.answerReview({ ...submission, durationMs: 9_999 })]);
    expect([a.review.replayed, b.review.replayed].sort()).toEqual([false, true]);
    expect({ ...a.review, replayed: false }).toEqual({ ...b.review, replayed: false });
    expect(await count('review_logs')).toBe(1);
    // The first submission to take the lock is recorded with its duration; the replay keeps it.
    expect((await one<{ duration_ms: number }>(sql`SELECT duration_ms FROM review_logs`)).duration_ms).toBe(a.review.replayed ? 9_999 : 1_500);

    await expect(review.answerReview({ ...submission, rating: Rating.Good })).rejects.toMatchObject({ code: 'review_id_reused' });
    await expect(review.answerReview({ ...submission, expectedVersion: 2 })).rejects.toMatchObject({ code: 'review_id_reused' });

    // Again → a learning step; answer it once due, then replay the first submission.
    clock.set(a.review.dueAfter);
    await review.answerReview(answer(userId, words.pies!.cardId, { expectedVersion: 2 }));
    await vocabulary.archiveVocabularyItem(userId, words.pies!.itemId);
    const replay = await review.answerReview(submission);
    expect(replay.review).toEqual({ ...a.review, replayed: true });
    expect(await count('review_logs')).toBe(2);

    await vocabulary.deleteVocabularyItem(userId, words.pies!.itemId);
    await expect(review.answerReview(submission)).rejects.toThrow(NotFoundError);
  });

  it('refuses cards that are not eligible, with nothing written', async () => {
    const userId = await appUser('a@example.com');
    const now = clock.now();
    const words = await saveWords(userId, ['later', 'exact', 'paused', 'fresh']);
    await setCard(words.later!.cardId, 1, new Date(now.getTime() + 1));
    await setCard(words.exact!.cardId, 2, now);
    await vocabulary.archiveVocabularyItem(userId, words.paused!.itemId);

    await expect(review.answerReview(answer(userId, words.later!.cardId))).rejects.toMatchObject({ code: 'card_not_due' });
    await expect(review.answerReview(answer(userId, words.paused!.cardId, { expectedVersion: 2 }))).rejects.toMatchObject({ code: 'card_suspended' });
    await expect(review.answerReview(answer(userId, words.exact!.cardId, { expectedVersion: 2 }))).rejects.toMatchObject({ code: 'card_changed' });
    settings.dailyNewLimit = 0;
    await expect(review.answerReview(answer(userId, words.fresh!.cardId))).rejects.toMatchObject({ code: 'new_limit_reached' });
    await expect(review.answerReview(answer(userId, words.fresh!.cardId, { clientReviewId: 'not-a-uuid' }))).rejects.toMatchObject({ code: 'validation_failed' });
    expect(await count('review_logs')).toBe(0);

    // Due exactly now is due.
    expect((await review.answerReview(answer(userId, words.exact!.cardId))).review.replayed).toBe(false);
  });

  it('refuses a submission prepared before archive and unarchive, keeping every FSRS field (AC-3)', async () => {
    const userId = await appUser('a@example.com');
    const words = await saveWords(userId, ['pies']);
    await setCard(words.pies!.cardId, 2, new Date(clock.now().getTime() - DAY));
    const prepared = (await review.getReviewQueue(userId)).cards[0]!;
    const fields = sql`SELECT state, due_at, stability, difficulty, reps, lapses, learning_step, last_review_at FROM cards WHERE id = ${words.pies!.cardId}`;
    const before = await one(fields);

    await vocabulary.archiveVocabularyItem(userId, words.pies!.itemId);
    await vocabulary.unarchiveVocabularyItem(userId, words.pies!.itemId);
    await expect(review.answerReview(answer(userId, prepared.cardId, { expectedVersion: prepared.version }))).rejects.toMatchObject({ code: 'card_changed' });
    expect(await one(fields)).toEqual(before);
    expect((await review.getReviewQueue(userId)).cards[0]?.version).toBe(3);
  });

  it('treats another user\'s card and history as missing', async () => {
    const owner = await appUser('a@example.com');
    const other = await appUser('b@example.com');
    const words = await saveWords(owner, ['pies']);
    await review.answerReview(answer(owner, words.pies!.cardId));

    await expect(review.answerReview(answer(other, words.pies!.cardId, { expectedVersion: 2 }))).rejects.toThrow(NotFoundError);
    expect((await review.getReviewQueue(other)).cards).toEqual([]);
    expect(await review.listItemReviews(other, words.pies!.itemId)).toEqual([]);
    await expect(vocabulary.getVocabularyItemDetail(other, words.pies!.itemId)).rejects.toThrow(NotFoundError);
  });
});

describe('daily new-card limit', () => {
  it('lets one of two parallel new answers take the last slot', async () => {
    const userId = await appUser('a@example.com');
    const words = await saveWords(userId, ['pies', 'kot']);
    settings.dailyNewLimit = 1;

    const results = await Promise.allSettled([words.pies!, words.kot!].map(word => review.answerReview(answer(userId, word.cardId))));
    expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const rejected = results.find(result => result.status === 'rejected');
    expect(rejected?.status === 'rejected' && rejected.reason).toMatchObject({ code: 'new_limit_reached' });
    expect((await review.getReviewQueue(userId)).counts.newRemaining).toBe(0);
  });

  it('frees a slot when the introducing item is deleted, and on a new local day', async () => {
    const userId = await appUser('a@example.com');
    const words = await saveWords(userId, ['pies', 'kot', 'mysz']);
    settings.dailyNewLimit = 1;
    await review.answerReview(answer(userId, words.pies!.cardId));
    await expect(review.answerReview(answer(userId, words.kot!.cardId))).rejects.toMatchObject({ code: 'new_limit_reached' });

    // Documented limitation (plan 5.B): deleting the item deletes its log.
    await vocabulary.deleteVocabularyItem(userId, words.pies!.itemId);
    await review.answerReview(answer(userId, words.kot!.cardId));
    await expect(review.answerReview(answer(userId, words.mysz!.cardId))).rejects.toMatchObject({ code: 'new_limit_reached' });

    // 23:00 UTC is already the next day in Warsaw, but not in UTC.
    clock.set('2026-12-21T23:00:00.000Z');
    settings.effectiveTimezone = 'UTC';
    expect((await review.getReviewQueue(userId, 0)).counts.newRemaining).toBe(0);
    settings.effectiveTimezone = 'Europe/Warsaw';
    expect((await review.getReviewQueue(userId, 0)).counts.newRemaining).toBe(1);
    await review.answerReview(answer(userId, words.mysz!.cardId));
  });

  it('refuses the queue and new answers for an unresolvable zone, but still answers due cards (D-60)', async () => {
    const userId = await appUser('a@example.com');
    const words = await saveWords(userId, ['pies', 'kot']);
    await setCard(words.kot!.cardId, 2, new Date(clock.now().getTime() - DAY));
    settings.effectiveTimezone = 'Mars/Olympus_Mons';

    await expect(review.getReviewQueue(userId)).rejects.toMatchObject({ code: 'timezone_unsupported' });
    await expect(review.answerReview(answer(userId, words.pies!.cardId))).rejects.toMatchObject({ code: 'timezone_unsupported' });
    const due = await review.answerReview(answer(userId, words.kot!.cardId));
    expect([due.review.replayed, due.queue]).toEqual([false, null]);
  });
});

describe('races with vocabulary changes', () => {
  it('serializes an answer with archive, delete, and edit without deadlocks', async () => {
    const userId = await appUser('a@example.com');
    const words = await saveWords(userId, ['arch', 'del', 'edit']);

    const [archAnswer] = await Promise.allSettled([review.answerReview(answer(userId, words.arch!.cardId)), vocabulary.archiveVocabularyItem(userId, words.arch!.itemId)]);
    const archived = await cardRow(words.arch!.cardId);
    if (archAnswer.status === 'fulfilled') {
      expect(archived.version).toBe(3);
    }
    else {
      expect(archAnswer.reason).toMatchObject({ code: 'card_suspended' });
      expect(archived.version).toBe(2);
    }

    const [delAnswer, deletion] = await Promise.allSettled([review.answerReview(answer(userId, words.del!.cardId)), vocabulary.deleteVocabularyItem(userId, words.del!.itemId)]);
    expect(deletion.status).toBe('fulfilled');
    if (delAnswer.status === 'rejected') {
      expect(delAnswer.reason).toBeInstanceOf(NotFoundError);
    }

    const results = await Promise.all([
      review.answerReview(answer(userId, words.edit!.cardId)),
      vocabulary.editVocabularyItem({ userId, itemId: words.edit!.itemId, expectedVersion: 1, note: 'note' }),
    ]);
    expect(results[1].note).toBe('note');
    expect((await cardRow(words.edit!.cardId)).version).toBe(2);
  });
});

describe('item history', () => {
  it('lists reviews newest first on the item detail (US-11)', async () => {
    const userId = await appUser('a@example.com');
    const words = await saveWords(userId, ['pies']);
    const first = await review.answerReview(answer(userId, words.pies!.cardId, { rating: Rating.Again }));
    clock.set(first.review.dueAfter);
    await review.answerReview(answer(userId, words.pies!.cardId, { expectedVersion: 2, rating: Rating.Good, durationMs: null }));

    const detail = await vocabulary.getVocabularyItemDetail(userId, words.pies!.itemId);
    expect(detail.item.card.version).toBe(3);
    expect(detail.reviews.map(entry => [entry.rating, entry.stateBefore, entry.durationMs])).toEqual([[Rating.Good, CardState.Learning, null], [Rating.Again, CardState.New, 1_500]]);
    expect(detail.reviews[1]!.reviewedAt.toISOString()).toBe(START);
  });
});
