// Public API of the review module (ARCHITECTURE.md section 4). Step 4.1: the
// scheduler; 4.3: the card lifecycle functions vocabulary calls inside its
// transactions (D-57); 4.5: queue, counts, answering, and item history.
import type { Database } from '../../db/client';
import type { Clock } from '../../shared/clock';
import { answerReview } from './application/answer-review';
import type { CardContentReader, ReviewHistoryEntry, ReviewSettings, Scheduler } from './application/ports';
import { getReviewQueue } from './application/review-queue';
import { createDrizzleCardLifecycle } from './infrastructure/drizzle-card-lifecycle';
import { createDrizzleReviewStore } from './infrastructure/drizzle-review-store';
import { loadTsFsrsScheduler } from './infrastructure/ts-fsrs-scheduler';

export type { AnswerReviewInput, AnswerReviewResult } from './application/answer-review';
export { MAX_DURATION_MS } from './application/answer-review';
export type { CardContent, CardContentReader, RecordedReview, ReviewHistoryEntry, ReviewOutcome, ReviewSettings, Scheduler, ScheduleRequest } from './application/ports';
export type { IntervalPreview, QueueCard, ReviewQueue } from './application/review-queue';
export { DEFAULT_QUEUE_LIMIT, MAX_QUEUE_LIMIT } from './application/review-queue';
export { CARD_STATES, CardState, RATINGS, Rating } from './domain/card-schedule';
export type { CardSchedule } from './domain/card-schedule';
export type { CardLifecycle, CardLifecycleInput } from './infrastructure/drizzle-card-lifecycle';
export { REVIEW_USER_LOCK_NAMESPACE } from './infrastructure/drizzle-review-store';

export type ReviewModuleDeps = Readonly<{
  db: Database;
  clock: Clock;
  /** Identity's settings read (ARCHITECTURE section 4: review depends on identity). */
  settings: (userId: string) => Promise<ReviewSettings>;
  /** Implemented by vocabulary and wired in the container (D-57). */
  content: CardContentReader;
}>;

export type ReviewModule = ReturnType<typeof createReviewModule>;

export function createReviewModule(deps: ReviewModuleDeps) {
  let scheduler: Promise<Scheduler> | undefined;
  /**
   * The FSRS-6 scheduler, loaded once per process (the library loads its model
   * asynchronously). The server plugin calls this at startup so a packaging or
   * configuration problem fails the start, not the first review.
   */
  const loadScheduler = () => {
    scheduler ??= loadTsFsrsScheduler();
    return scheduler;
  };
  const store = createDrizzleReviewStore(deps.db);
  const queueDeps = { store, content: deps.content, settings: deps.settings, loadScheduler, clock: deps.clock };
  return {
    loadScheduler,
    /** Transaction-bound card create, suspend, and resume, for vocabulary only (D-57). */
    cards: createDrizzleCardLifecycle(loadScheduler),
    getReviewQueue: getReviewQueue(queueDeps),
    answerReview: answerReview(queueDeps),
    /** A vocabulary item's reviews, newest first (US-11); empty for another user's item. */
    listItemReviews: (userId: string, vocabularyItemId: string): Promise<readonly ReviewHistoryEntry[]> => store.itemHistory(userId, vocabularyItemId),
  };
}
