import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Transaction } from '../../../db/client';
import { cards } from '../../../db/schema/review';
import type { Scheduler } from '../application/ports';

export type CardLifecycleInput = Readonly<{ userId: string; vocabularyItemId: string; now: Date }>;

/**
 * Card changes that vocabulary makes inside its own transactions (D-57). The
 * caller has already locked or inserted the item, so the lock order stays
 * item → card. None of these functions touches an FSRS scheduling field
 * except `create`, which writes the scheduler's new card.
 */
export type CardLifecycle = Readonly<{
  /** Creates the item's recognition card: New, due at `now` (US-06). */
  create: (tx: Transaction, input: CardLifecycleInput) => Promise<void>;
  /**
   * Suspends the item's card and increments its version, so submissions
   * prepared before the change fail (AC-3). Returns false when it was already suspended.
   */
  suspend: (tx: Transaction, input: CardLifecycleInput) => Promise<boolean>;
  /** Resumes a suspended card with its FSRS state unchanged (US-14); increments its version. */
  resume: (tx: Transaction, input: CardLifecycleInput) => Promise<boolean>;
}>;

export function createDrizzleCardLifecycle(loadScheduler: () => Promise<Scheduler>): CardLifecycle {
  const itemCard = (input: CardLifecycleInput) => and(eq(cards.vocabularyItemId, input.vocabularyItemId), eq(cards.userId, input.userId));

  return {
    async create(tx, input) {
      const scheduler = await loadScheduler();
      const schedule = scheduler.newCard(input.now);
      await tx.insert(cards).values({
        userId: input.userId,
        vocabularyItemId: input.vocabularyItemId,
        state: schedule.state,
        dueAt: schedule.dueAt,
        stability: schedule.stability,
        difficulty: schedule.difficulty,
        reps: schedule.reps,
        lapses: schedule.lapses,
        learningStep: schedule.learningStep,
        lastReviewAt: schedule.lastReviewAt,
        schedulerVersion: scheduler.version,
      });
    },

    async suspend(tx, input) {
      const rows = await tx.update(cards)
        .set({ suspendedAt: input.now, version: sql`${cards.version} + 1`, updatedAt: sql`now()` })
        .where(and(itemCard(input), isNull(cards.suspendedAt)))
        .returning({ id: cards.id });
      return rows.length > 0;
    },

    async resume(tx, input) {
      const rows = await tx.update(cards)
        .set({ suspendedAt: null, version: sql`${cards.version} + 1`, updatedAt: sql`now()` })
        .where(and(itemCard(input), isNotNull(cards.suspendedAt)))
        .returning({ id: cards.id });
      return rows.length > 0;
    },
  };
}
