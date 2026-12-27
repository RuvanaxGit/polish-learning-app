import { DefaultScheduler } from 'ts-fsrs';
import type { DefaultSchedulerCard } from 'ts-fsrs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Scheduler } from '../application/ports';
import { CardState, RATINGS } from '../domain/card-schedule';
import type { CardSchedule, Rating } from '../domain/card-schedule';
import { FSRS_CONFIG, fromLibraryCard, loadTsFsrsScheduler, toLibraryCard } from './ts-fsrs-scheduler';

// Plan 5.G (R-29): is the stored card form enough? Each review sequence runs
// twice and is compared at every step:
//   in memory  – ts-fsrs cards passed straight from one review to the next, as
//                the library intends (each card keeps the random id the library
//                generated, and its own scheduleStatus and scheduledDays);
//   persisted  – our Scheduler port, with the card written to and read back from
//                the planned columns (dates as ISO strings, as a database row
//                would hold them) between every review.
// Cards, logs, and previews must be identical. Nothing is assumed derivable:
// the library's own card and revlog objects are compared field by field.

type LibraryScheduler = Awaited<ReturnType<typeof DefaultScheduler<'FSRS-6'>>>;
type LibraryCard = DefaultSchedulerCard<'FSRS-6'>;

const MINUTE = 60_000;
const DAY = 86_400_000;
const MAX_REVIEWS = 5;

/** The row the planned `cards` columns hold (D-58), as a database client returns it. */
type StoredRow = Readonly<{
  state: number;
  due_at: string;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  learning_step: number;
  last_review_at: string | null;
}>;

function store(card: CardSchedule): StoredRow {
  return JSON.parse(JSON.stringify({
    state: card.state,
    due_at: card.dueAt.toISOString(),
    stability: card.stability,
    difficulty: card.difficulty,
    reps: card.reps,
    lapses: card.lapses,
    learning_step: card.learningStep,
    last_review_at: card.lastReviewAt?.toISOString() ?? null,
  })) as StoredRow;
}

function load(row: StoredRow): CardSchedule {
  return {
    state: row.state as CardState,
    dueAt: new Date(row.due_at),
    stability: row.stability,
    difficulty: row.difficulty,
    reps: row.reps,
    lapses: row.lapses,
    learningStep: row.learning_step,
    lastReviewAt: row.last_review_at === null ? null : new Date(row.last_review_at),
  };
}

/** Everything except the library's card id (it only seeds fuzz, which is off). */
function withoutCardId<T extends { cardId?: unknown }>(value: T): Omit<T, 'cardId'> {
  const { cardId: _cardId, ...rest } = value;
  return rest;
}

type Timing = 'on-time' | 'late' | 'overdue';
type Variant = Readonly<{ timing: Timing; start: string; retentions: readonly number[] }>;

/** When the next review happens, given the card it is made on. */
function nextReviewTime(card: LibraryCard, timing: Timing): Date {
  const due = card.dueAt.getTime();
  const interval = card.lastReviewAt === null ? 0 : due - card.lastReviewAt.getTime();
  switch (timing) {
    case 'on-time':
      return new Date(due);
    case 'late':
      // A learning card 7 minutes late; a review card 3 days and 5 hours late.
      return new Date(due + (interval < DAY ? 7 * MINUTE : 3 * DAY + 5 * 60 * MINUTE));
    case 'overdue':
      return new Date(due + 45 * DAY + 13 * MINUTE);
  }
}

const variants: Variant[] = [];
for (const timing of ['on-time', 'late', 'overdue'] as const) {
  // Midday; five minutes before UTC midnight (learning steps cross it); exactly UTC midnight.
  for (const start of ['2026-12-21T10:00:00.000Z', '2026-12-21T23:55:00.000Z', '2026-12-22T00:00:00.000Z']) {
    // Constant retention, and a different retention at every review.
    for (const retentions of [[0.9, 0.9, 0.9, 0.9, 0.9], [0.9, 0.7, 0.97, 0.8, 0.85]]) {
      variants.push({ timing, start, retentions });
    }
  }
}

let scheduler: Scheduler;
const libraryByPercent = new Map<number, LibraryScheduler>();

beforeAll(async () => {
  scheduler = await loadTsFsrsScheduler();
  for (const percent of [70, 80, 85, 90, 97]) {
    libraryByPercent.set(percent, await DefaultScheduler<'FSRS-6'>({ ...FSRS_CONFIG, desiredRetention: percent / 100 }));
  }
});

function library(retention: number): LibraryScheduler {
  const instance = libraryByPercent.get(Math.round(retention * 100));
  if (!instance) {
    throw new Error(`no library scheduler for ${retention}`);
  }
  return instance;
}

type Stats = {
  reviews: number;
  coverage: Set<string>;
  timings: Set<Timing>;
  reviewsAtUtcMidnight: number;
  utcDateCrossedWithinDay: number;
  retentionChanges: number;
};

// Representative sequences (risk-based testing, plan section 6): together they
// pass through New, both learning steps, Review, and Relearning, and at every
// step all four ratings are checked against the stored form before the
// sequence's own rating is followed.
const SEQUENCES: readonly (readonly Rating[])[] = [
  [3, 3, 3, 3, 3], // New → learning step 1 → Review → Review
  [1, 1, 3, 3, 1], // learning step 0 twice → step 1 → Review → lapse
  [4, 1, 1, 3, 3], // straight to Review → Relearning twice → back to Review
  [2, 3, 1, 4, 2], // Hard on New, Again inside learning, Easy graduation
];

/**
 * Follows one rating sequence. `memory` is the library card; `row` is what the
 * database would hold for the same history.
 */
function walk(variant: Variant, sequence: readonly Rating[], memory: LibraryCard, row: StoredRow, depth: number, stats: Stats): void {
  const path = sequence.slice(0, depth);
  const next = sequence[depth];
  if (next === undefined) {
    return;
  }
  const where = `${variant.timing} ${variant.start} [${variant.retentions.join(',')}] after [${path.join(',')}]`;
  const retention = variant.retentions[depth] ?? 0.9;
  const lib = library(retention);
  const now = nextReviewTime(memory, variant.timing);

  // The card read back from storage equals the uninterrupted card, including
  // the library fields that are not stored (scheduleStatus, scheduledDays).
  const loaded = load(row);
  expect(loaded, where).toEqual(fromLibraryCard(memory));
  expect(withoutCardId(toLibraryCard(loaded)), where).toEqual(withoutCardId({ ...memory }));

  const memoryPreview = [...lib.preview({ card: memory, now })];
  const reconstructedPreview = [...lib.preview({ card: toLibraryCard(loaded), now })];
  const portPreview = scheduler.preview({ card: loaded, now, desiredRetention: retention });

  let following: { memory: LibraryCard; row: StoredRow } | undefined;
  for (const rating of RATINGS) {
    const fromMemory = memoryPreview.find(item => item.grade === rating);
    const fromReconstructed = reconstructedPreview.find(item => item.grade === rating);
    if (!fromMemory || !fromReconstructed) {
      throw new Error(`preview misses rating ${rating}`);
    }
    // Library cards and revlogs from the reconstructed card equal the in-memory ones.
    expect(withoutCardId(fromReconstructed.card), where).toEqual(withoutCardId(fromMemory.card));
    expect(withoutCardId(fromReconstructed.revlog), where).toEqual(withoutCardId(fromMemory.revlog));

    const memoryReview = lib.review({ card: memory, now, grade: rating });
    const portReview = scheduler.review({ card: loaded, now, desiredRetention: retention, rating });
    // Preview equals review, in the library and through the port.
    expect(withoutCardId(memoryReview.card), where).toEqual(withoutCardId(fromMemory.card));
    expect(withoutCardId(memoryReview.revlog), where).toEqual(withoutCardId(fromMemory.revlog));
    expect(portPreview[rating], where).toEqual(portReview);
    expect(portReview.card, where).toEqual(fromLibraryCard(memoryReview.card));
    expect(portReview.reviewedAt, where).toEqual(now);

    // The library's log of this review is fully determined by the card before
    // it, the rating, and the review time: what review_logs stores (D-58).
    const { reps: _reps, lapses: _lapses, ...cardBefore } = withoutCardId(toLibraryCard(loaded));
    expect(withoutCardId(memoryReview.revlog), where).toStrictEqual({ ...cardBefore, reviewTime: now, rating });

    stats.reviews++;
    stats.coverage.add(`${loaded.state}:${loaded.learningStep}:${rating}`);
    stats.timings.add(variant.timing);
    if (now.getTime() % DAY === 0) {
      stats.reviewsAtUtcMidnight++;
    }
    const last = loaded.lastReviewAt;
    if (last && now.getTime() - last.getTime() < DAY && new Date(now).getUTCDate() !== last.getUTCDate()) {
      stats.utcDateCrossedWithinDay++;
    }
    if (depth > 0 && variant.retentions[depth] !== variant.retentions[depth - 1]) {
      stats.retentionChanges++;
    }

    if (rating === next) {
      following = { memory: memoryReview.card, row: store(portReview.card) };
    }
  }
  if (following) {
    walk(variant, sequence, following.memory, following.row, depth + 1, stats);
  }
}

describe('FSRS persistence round trip (plan 5.G)', () => {
  it('keeps cards, logs, and previews identical through the stored form, for representative sequences in every timing, start, and retention variant', () => {
    const stats: Stats = { reviews: 0, coverage: new Set(), timings: new Set(), reviewsAtUtcMidnight: 0, utcDateCrossedWithinDay: 0, retentionChanges: 0 };
    for (const variant of variants) {
      for (const sequence of SEQUENCES) {
        const start = new Date(variant.start);
        // The library generates a random card id here; the port uses a constant one.
        const memory = library(0.9).newCard({ now: start });
        walk(variant, sequence, memory, store(scheduler.newCard(start)), 0, stats);
      }
    }

    // Four ratings checked at each of five steps, per sequence and variant.
    expect(stats.reviews).toBe(4 * MAX_REVIEWS * SEQUENCES.length * variants.length);
    // Every state, every learning and relearning step, every rating.
    const expectedCoverage = [
      [CardState.New, 0],
      [CardState.Learning, 0],
      [CardState.Learning, 1],
      [CardState.Review, 0],
      [CardState.Relearning, 0],
    ].flatMap(([state, step]) => RATINGS.map(rating => `${state}:${step}:${rating}`));
    expect([...stats.coverage].sort()).toEqual(expectedCoverage.sort());
    expect([...stats.timings].sort()).toEqual(['late', 'on-time', 'overdue']);
    expect(stats.reviewsAtUtcMidnight).toBeGreaterThan(0);
    expect(stats.utcDateCrossedWithinDay).toBeGreaterThan(0);
    expect(stats.retentionChanges).toBeGreaterThan(0);
  });

  it('rebuilds a card from its review history alone (creation time, then rating, time, and retention per log)', () => {
    const created = new Date('2026-12-21T23:55:00.000Z');
    const history: { rating: Rating; at: Date; retention: number }[] = [];
    let card = scheduler.newCard(created);
    const ratings: Rating[] = [3, 1, 3, 3, 4, 1, 2, 3];
    const retentions = [0.9, 0.9, 0.8, 0.97, 0.7, 0.9, 0.85, 0.9];
    ratings.forEach((rating, index) => {
      const at = new Date(card.dueAt.getTime() + index * 37 * MINUTE);
      const retention = retentions[index] ?? 0.9;
      history.push({ rating, at, retention });
      card = load(store(scheduler.review({ card, rating, now: at, desiredRetention: retention }).card));
    });

    let replayed = scheduler.newCard(created);
    for (const entry of history) {
      replayed = scheduler.review({ card: replayed, rating: entry.rating, now: entry.at, desiredRetention: entry.retention }).card;
    }
    expect(replayed).toEqual(card);
  });
});
