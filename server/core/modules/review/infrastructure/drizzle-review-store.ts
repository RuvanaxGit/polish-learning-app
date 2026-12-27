import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../../db/client';
import { cards, reviewLogs } from '../../../db/schema/review';
import { CARD_STATES, CardState, RATINGS } from '../domain/card-schedule';
import type { Rating } from '../domain/card-schedule';
import type { AnswerTransaction, RecordedReview, ReviewStore, StoredCard } from '../application/ports';

/**
 * Per-user advisory lock for answering (D-55): `pg_advisory_xact_lock(namespace,
 * hashtext(user id))`. Its own namespace keeps it apart from LLM_LEDGER_LOCK; a
 * hash collision only makes two users wait for each other.
 */
export const REVIEW_USER_LOCK_NAMESPACE = 0x52455657;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function asState(value: number): CardState {
  const state = CARD_STATES.find(candidate => candidate === value);
  if (state === undefined) {
    throw new Error('Unexpected card state');
  }
  return state;
}

function asRating(value: number): Rating {
  const rating = RATINGS.find(candidate => candidate === value);
  if (rating === undefined) {
    throw new Error('Unexpected rating');
  }
  return rating;
}

type CardRow = typeof cards.$inferSelect;

function toStoredCard(row: CardRow): StoredCard {
  return {
    id: row.id,
    vocabularyItemId: row.vocabularyItemId,
    version: row.version,
    suspended: row.suspendedAt !== null,
    createdAt: row.createdAt,
    schedule: {
      state: asState(row.state),
      dueAt: row.dueAt,
      stability: row.stability,
      difficulty: row.difficulty,
      reps: row.reps,
      lapses: row.lapses,
      learningStep: row.learningStep,
      lastReviewAt: row.lastReviewAt,
    },
  };
}

const active = (userId: string) => and(eq(cards.userId, userId), isNull(cards.suspendedAt));

async function countIntroductions(executor: Database | Transaction, userId: string, since: Date): Promise<number> {
  const [row] = await executor.select({ n: sql<number>`count(*)::int` }).from(reviewLogs)
    .where(and(eq(reviewLogs.userId, userId), eq(reviewLogs.stateBefore, CardState.New), gte(reviewLogs.reviewedAt, since)));
  return row?.n ?? 0;
}

function answerTransaction(tx: Transaction, userId: string): AnswerTransaction {
  return {
    async findReview(clientReviewId): Promise<RecordedReview | null> {
      const [row] = await tx.select().from(reviewLogs)
        .where(and(eq(reviewLogs.userId, userId), eq(reviewLogs.clientReviewId, clientReviewId)))
        .limit(1);
      return row
        ? { cardId: row.cardId, rating: asRating(row.rating), reviewedVersion: row.cardVersion, stateAfter: asState(row.stateAfter), dueAfter: row.dueAfter, reviewedAt: row.reviewedAt }
        : null;
    },

    async lockCard(cardId) {
      if (!UUID.test(cardId)) {
        return null;
      }
      const [row] = await tx.select().from(cards).where(and(eq(cards.id, cardId), eq(cards.userId, userId))).for('update');
      return row ? toStoredCard(row) : null;
    },

    countIntroductions: since => countIntroductions(tx, userId, since),

    async saveReview({ clientReviewId, card, outcome, desiredRetention, durationMs, schedulerVersion }) {
      const before = card.schedule;
      const after = outcome.card;
      const updated = await tx.update(cards)
        .set({
          state: after.state,
          dueAt: after.dueAt,
          stability: after.stability,
          difficulty: after.difficulty,
          reps: after.reps,
          lapses: after.lapses,
          learningStep: after.learningStep,
          lastReviewAt: after.lastReviewAt,
          schedulerVersion,
          version: sql`${cards.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(and(eq(cards.id, card.id), eq(cards.userId, userId), eq(cards.version, card.version)))
        .returning({ id: cards.id });
      if (updated.length !== 1) {
        throw new Error('Locked card changed during the review');
      }
      await tx.insert(reviewLogs).values({
        userId,
        cardId: card.id,
        clientReviewId,
        cardVersion: card.version,
        rating: outcome.rating,
        stateBefore: before.state,
        stateAfter: after.state,
        dueBefore: before.dueAt,
        dueAfter: after.dueAt,
        stabilityBefore: before.stability,
        stabilityAfter: after.stability,
        difficultyBefore: before.difficulty,
        difficultyAfter: after.difficulty,
        learningStepBefore: before.learningStep,
        learningStepAfter: after.learningStep,
        desiredRetention,
        reviewedAt: outcome.reviewedAt,
        durationMs,
        schedulerVersion,
      });
    },
  };
}

export function createDrizzleReviewStore(db: Database): ReviewStore {
  return {
    answerTransaction: (userId, work) => db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${REVIEW_USER_LOCK_NAMESPACE}::int, hashtext(${userId}))`);
      return work(answerTransaction(tx, userId));
    }, { isolationLevel: 'read committed' }),

    async counts(userId, now) {
      const [row] = await db.select({
        due: sql<number>`(count(*) FILTER (WHERE ${cards.state} = ${CardState.Review} AND ${cards.dueAt} <= ${now}))::int`,
        learning: sql<number>`(count(*) FILTER (WHERE ${cards.state} IN (${CardState.Learning}, ${CardState.Relearning})))::int`,
        nextDueAt: sql<Date | null>`min(${cards.dueAt}) FILTER (WHERE ${cards.state} <> ${CardState.New} AND ${cards.dueAt} > ${now})`.mapWith(cards.dueAt),
      }).from(cards).where(active(userId));
      return {
        due: row?.due ?? 0,
        learning: row?.learning ?? 0,
        nextDueAt: row?.nextDueAt ?? null,
      };
    },

    countIntroductions: (userId, since) => countIntroductions(db, userId, since),

    async dueCards(userId, now, limit) {
      const rows = await db.select().from(cards)
        .where(and(active(userId), inArray(cards.state, [CardState.Learning, CardState.Review, CardState.Relearning]), lte(cards.dueAt, now)))
        .orderBy(sql`${cards.state} = ${CardState.Review}`, asc(cards.dueAt), asc(cards.id))
        .limit(limit);
      return rows.map(toStoredCard);
    },

    async newCards(userId, limit) {
      const rows = await db.select().from(cards)
        .where(and(active(userId), eq(cards.state, CardState.New)))
        .orderBy(asc(cards.createdAt), asc(cards.id))
        .limit(limit);
      return rows.map(toStoredCard);
    },

    async itemHistory(userId, vocabularyItemId) {
      if (!UUID.test(vocabularyItemId)) {
        return [];
      }
      const rows = await db.select({
        reviewedAt: reviewLogs.reviewedAt,
        rating: reviewLogs.rating,
        stateBefore: reviewLogs.stateBefore,
        stateAfter: reviewLogs.stateAfter,
        dueAfter: reviewLogs.dueAfter,
        durationMs: reviewLogs.durationMs,
      }).from(reviewLogs)
        .innerJoin(cards, and(eq(cards.id, reviewLogs.cardId), eq(cards.userId, reviewLogs.userId)))
        .where(and(eq(reviewLogs.userId, userId), eq(cards.vocabularyItemId, vocabularyItemId)))
        .orderBy(desc(reviewLogs.reviewedAt), desc(reviewLogs.id));
      return rows.map(row => ({ ...row, rating: asRating(row.rating), stateBefore: asState(row.stateBefore), stateAfter: asState(row.stateAfter) }));
    },
  };
}
