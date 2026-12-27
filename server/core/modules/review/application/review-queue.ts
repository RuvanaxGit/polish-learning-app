import type { Clock } from '../../../shared/clock';
import { ValidationError } from '../../../shared/errors';
import { localDayStart } from '../../../shared/local-day';
import type { CardState, Rating } from '../domain/card-schedule';
import { RATINGS } from '../domain/card-schedule';
import type { CardContent, CardContentReader, ReviewSettings, ReviewStore, Scheduler, StoredCard } from './ports';

export const DEFAULT_QUEUE_LIMIT = 10;
export const MAX_QUEUE_LIMIT = 50;

/** What the card would become with each rating; the client shows the interval from `now` (US-08). */
export type IntervalPreview = Readonly<{ rating: Rating; dueAt: Date; state: CardState }>;

export type QueueCard = Readonly<{
  cardId: string;
  vocabularyItemId: string;
  /** The version an answer must send as `expectedVersion` (D-55). */
  version: number;
  state: CardState;
  dueAt: Date;
  content: CardContent;
  previews: readonly IntervalPreview[];
}>;

export type ReviewQueue = Readonly<{
  /** The server's time, so the client waits for learning cards without trusting its own clock (D-55). */
  now: Date;
  /** Active cards only: suspended cards and cards of archived items are excluded (D-62). */
  counts: Readonly<{ due: number; learning: number; newRemaining: number }>;
  /** US-08 order: due learning/relearning, due review (oldest due first), then new cards up to the remaining limit. */
  cards: readonly QueueCard[];
  /** For "All done for now": the next time a Learning, Review, or Relearning card becomes due. */
  nextDueAt: Date | null;
}>;

export type QueueDeps = Readonly<{
  store: ReviewStore;
  content: CardContentReader;
  settings: (userId: string) => Promise<ReviewSettings>;
  loadScheduler: () => Promise<Scheduler>;
  clock: Clock;
}>;

export function checkQueueLimit(limit: number): void {
  if (!Number.isInteger(limit) || limit < 0 || limit > MAX_QUEUE_LIMIT) {
    throw new ValidationError('Invalid limit', [{ path: 'limit', message: `Must be 0 to ${MAX_QUEUE_LIMIT}` }]);
  }
}

/**
 * Builds the queue at `now`. Throws `timezone_unsupported` when the stored zone
 * does not resolve, since the new-card count needs the local day (D-60).
 */
export async function buildQueue(deps: QueueDeps, userId: string, settings: ReviewSettings, now: Date, limit: number): Promise<ReviewQueue> {
  const dayStart = localDayStart(now, settings.effectiveTimezone);
  const [counts, introduced] = await Promise.all([deps.store.counts(userId, now), deps.store.countIntroductions(userId, dayStart)]);
  const newRemaining = Math.max(0, settings.dailyNewLimit - introduced);

  let cards: readonly StoredCard[] = [];
  if (limit > 0) {
    const due = await deps.store.dueCards(userId, now, limit);
    const newSlots = Math.min(newRemaining, limit - due.length);
    cards = newSlots > 0 ? [...due, ...await deps.store.newCards(userId, newSlots)] : due;
  }

  const contents = cards.length === 0 ? new Map<string, CardContent>() : await deps.content.contentFor(userId, cards.map(card => card.vocabularyItemId));
  const scheduler = await deps.loadScheduler();
  const queueCards = cards.flatMap((card): QueueCard[] => {
    const content = contents.get(card.vocabularyItemId);
    // Deleted between the two reads: left out; the next queue is consistent again.
    if (!content) {
      return [];
    }
    const outcomes = scheduler.preview({ card: card.schedule, now, desiredRetention: settings.desiredRetention });
    return [{
      cardId: card.id,
      vocabularyItemId: card.vocabularyItemId,
      version: card.version,
      state: card.schedule.state,
      dueAt: card.schedule.dueAt,
      content,
      previews: RATINGS.map(rating => ({ rating, dueAt: outcomes[rating].card.dueAt, state: outcomes[rating].card.state })),
    }];
  });

  return { now, counts: { due: counts.due, learning: counts.learning, newRemaining }, cards: queueCards, nextDueAt: counts.nextDueAt };
}

/** Today's counts and the next cards with interval previews (US-08). `limit = 0` returns counts only (D-62). */
export function getReviewQueue(deps: QueueDeps) {
  return async (userId: string, limit: number = DEFAULT_QUEUE_LIMIT): Promise<ReviewQueue> => {
    checkQueueLimit(limit);
    const settings = await deps.settings(userId);
    return buildQueue(deps, userId, settings, deps.clock.now(), limit);
  };
}
