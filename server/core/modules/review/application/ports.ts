import type { GrammaticalTags } from '../../../../../shared/contracts/dictionary';
import type { TranslationLanguage } from '../../../../../shared/contracts/settings';
import type { CardSchedule, CardState, Rating } from '../domain/card-schedule';

/** The result of rating a card at an instant. */
export type ReviewOutcome = Readonly<{
  rating: Rating;
  /**
   * The instant the review was scheduled at: the requested time, or the card's
   * `lastReviewAt` when the clock is behind it (a review is never dated before
   * the previous one, D-52).
   */
  reviewedAt: Date;
  /** The card after the review. */
  card: CardSchedule;
}>;

export type ScheduleRequest = Readonly<{
  card: CardSchedule;
  now: Date;
  /** The user's desired retention (settings, 0.70–0.97 in steps of 0.01). */
  desiredRetention: number;
}>;

/**
 * Spaced-repetition scheduling (D-12, D-52). Pure and synchronous: no I/O and
 * no clock of its own; callers pass `now` from the injected Clock. Preview and
 * review use the same computation, so a preview equals the review made with the
 * same card, time, and retention.
 */
export interface Scheduler {
  /**
   * Deterministic identifier of the library version, model, and scheduling
   * configuration (not the retention, which is stored per review). Stored on
   * every card and review log.
   */
  readonly version: string;
  newCard(now: Date): CardSchedule;
  preview(request: ScheduleRequest): Readonly<Record<Rating, ReviewOutcome>>;
  review(request: ScheduleRequest & Readonly<{ rating: Rating }>): ReviewOutcome;
}

// ---------------------------------------------------------------------------
// Review engine (step 4.5; D-55, D-57, D-62).

/** The settings review needs, read through identity (ARCHITECTURE section 4). */
export type ReviewSettings = Readonly<{
  /** The stored zone, or the default; may be unresolvable (D-60). */
  effectiveTimezone: string;
  dailyNewLimit: number;
  desiredRetention: number;
}>;

/** A card row as review stores it. */
export type StoredCard = Readonly<{
  id: string;
  vocabularyItemId: string;
  version: number;
  suspended: boolean;
  createdAt: Date;
  schedule: CardSchedule;
}>;

/** A recorded review, as the log keeps it; replays return it unchanged (D-55). */
export type RecordedReview = Readonly<{
  cardId: string;
  rating: Rating;
  /** The card version the review was made on. */
  reviewedVersion: number;
  stateAfter: CardState;
  dueAfter: Date;
  reviewedAt: Date;
}>;

export type NewReview = Readonly<{
  clientReviewId: string;
  card: StoredCard;
  outcome: ReviewOutcome;
  desiredRetention: number;
  durationMs: number | null;
  schedulerVersion: string;
}>;

/** Reads and writes inside the answer transaction, after the per-user advisory lock. */
export interface AnswerTransaction {
  findReview(clientReviewId: string): Promise<RecordedReview | null>;
  /** Locks the card row (lock order: advisory lock → card → log, D-57). */
  lockCard(cardId: string): Promise<StoredCard | null>;
  /** Reviews of New cards since `since` (D-55: the daily new-card limit). */
  countIntroductions(since: Date): Promise<number>;
  /** Updates the card, increments its version, and appends the log. */
  saveReview(review: NewReview): Promise<void>;
}

export type StudyCounts = Readonly<{
  /** Review cards due now. */
  due: number;
  /** Learning and Relearning cards, due now or later (D-62, AC-6). */
  learning: number;
  /** The earliest due time after now among Learning, Review, and Relearning cards. */
  nextDueAt: Date | null;
}>;

export type ReviewHistoryEntry = Readonly<{
  reviewedAt: Date;
  rating: Rating;
  stateBefore: CardState;
  stateAfter: CardState;
  dueAfter: Date;
  durationMs: number | null;
}>;

/** Every method is scoped by user and ignores suspended cards (D-62). */
export interface ReviewStore {
  /** One READ COMMITTED transaction that first takes the user's advisory lock (D-55). */
  answerTransaction<T>(userId: string, work: (tx: AnswerTransaction) => Promise<T>): Promise<T>;
  counts(userId: string, now: Date): Promise<StudyCounts>;
  countIntroductions(userId: string, since: Date): Promise<number>;
  /** Due Learning and Relearning cards by due time, then due Review cards, oldest due first. */
  dueCards(userId: string, now: Date, limit: number): Promise<readonly StoredCard[]>;
  /** New cards in the order they were added. */
  newCards(userId: string, limit: number): Promise<readonly StoredCard[]>;
  /** Newest first; empty for another user's item. */
  itemHistory(userId: string, vocabularyItemId: string): Promise<readonly ReviewHistoryEntry[]>;
}

/** What a card shows, from the vocabulary item's snapshot (PRD US-08, section 4.1). */
export type CardContent = Readonly<{
  kind: 'lemma' | 'form';
  frontText: string;
  /** Shown as a hint on form cards (`psa` → from `pies`). */
  lemma: string;
  formTags: readonly GrammaticalTags[] | null;
  translation: string;
  translationLanguage: TranslationLanguage;
  note: string | null;
}>;

/**
 * Defined by review, implemented by vocabulary and wired in the container
 * (D-57). Called after the answer transaction commits; a plain read without
 * row locks. Items not found are left out.
 */
export interface CardContentReader {
  contentFor(userId: string, vocabularyItemIds: readonly string[]): Promise<ReadonlyMap<string, CardContent>>;
}
