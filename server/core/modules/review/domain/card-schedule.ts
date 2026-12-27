// The scheduling state of a review card, as the review module stores it
// (planned `cards` columns, D-58). It is independent of the scheduling library:
// only review/infrastructure knows how ts-fsrs represents a card (D-52).

/** FSRS card states. The numbers are the stored `smallint` values (ARCHITECTURE 7.5). */
export const CardState = {
  New: 0,
  Learning: 1,
  Review: 2,
  Relearning: 3,
} as const;
export type CardState = typeof CardState[keyof typeof CardState];
export const CARD_STATES: readonly CardState[] = [CardState.New, CardState.Learning, CardState.Review, CardState.Relearning];

/** Review ratings (PRD US-08). The numbers are the stored `smallint` values. */
export const Rating = {
  Again: 1,
  Hard: 2,
  Good: 3,
  Easy: 4,
} as const;
export type Rating = typeof Rating[keyof typeof Rating];
export const RATINGS: readonly Rating[] = [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy];

/**
 * Everything the scheduler needs to continue a card's history. These are the
 * only persisted scheduling fields: anything else the library uses must be
 * derivable from them, which the round-trip tests prove (plan 5.G).
 */
export type CardSchedule = Readonly<{
  state: CardState;
  /** When the card is next due; equal to the creation time for a new card. */
  dueAt: Date;
  /** FSRS memory stability in days; 0 for a new card. */
  stability: number;
  /** FSRS difficulty; 0 for a new card. */
  difficulty: number;
  reps: number;
  lapses: number;
  /** Index of the current (re)learning step; 0 outside learning. */
  learningStep: number;
  /** Null exactly while the card is new. */
  lastReviewAt: Date | null;
}>;
