import { DefaultScheduler, default_w, FSRSVersion } from 'ts-fsrs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Scheduler } from '../application/ports';
import { CardState, RATINGS, Rating } from '../domain/card-schedule';
import type { CardSchedule } from '../domain/card-schedule';
import {
  FSRS6_DEFAULT_WEIGHTS,
  FSRS_CONFIG,
  SCHEDULER_VERSION,
  allowedRetentionPercents,
  checkLoadedScheduler,
  deriveScheduleStatus,
  deriveScheduledDays,
  loadTsFsrsScheduler,
} from './ts-fsrs-scheduler';

// Fixed-timestamp scheduling results (AGENTS.md "FSRS scheduling") and the
// pinned configuration (D-52). The exhaustive persistence check is in
// ts-fsrs-round-trip.test.ts.

const T0 = new Date('2026-12-21T10:00:00.000Z');
const RETENTION = 0.9;

let scheduler: Scheduler;

beforeAll(async () => {
  scheduler = await loadTsFsrsScheduler();
});

function review(card: CardSchedule, rating: Rating, now: Date = card.dueAt, desiredRetention = RETENTION): CardSchedule {
  return scheduler.review({ card, rating, now, desiredRetention }).card;
}

/** The card states the golden table starts from, reached on time from one new card at T0. */
function states() {
  const fresh = scheduler.newCard(T0);
  const learningStep0 = review(fresh, Rating.Again);
  const learningStep1 = review(fresh, Rating.Good);
  const reviewCard = review(learningStep1, Rating.Good);
  const relearning = review(reviewCard, Rating.Again);
  return { fresh, learningStep0, learningStep1, reviewCard, relearning };
}

type Expected = Readonly<{ state: CardState; dueAt: string; learningStep: number; reps: number; lapses: number; stability: number; difficulty: number }>;

function expectOutcome(card: CardSchedule, expected: Expected): void {
  expect({ state: card.state, dueAt: card.dueAt.toISOString(), learningStep: card.learningStep, reps: card.reps, lapses: card.lapses })
    .toEqual({ state: expected.state, dueAt: expected.dueAt, learningStep: expected.learningStep, reps: expected.reps, lapses: expected.lapses });
  expect(card.stability).toBeCloseTo(expected.stability, 6);
  expect(card.difficulty).toBeCloseTo(expected.difficulty, 6);
}

describe('configuration (D-52)', () => {
  it('pins the library version and the FSRS-6 default weights', () => {
    expect(FSRSVersion).toBe('v6.0.1');
    expect([...FSRS6_DEFAULT_WEIGHTS]).toEqual(default_w);
    expect(FSRS6_DEFAULT_WEIGHTS).toHaveLength(21);
  });

  it('selects FSRS-6 explicitly because the library default is FSRS-7', async () => {
    const libraryDefault = await DefaultScheduler();
    expect(libraryDefault.definition.model.name).toBe('fsrs-7');
    expect(FSRS_CONFIG.version).toBe('FSRS-6');
  });

  it('describes library, model, and configuration in a deterministic version string', () => {
    expect(SCHEDULER_VERSION).toBe('ts-fsrs@6.0.1;FSRS-6;weights=fsrs6-default;learning=1m,10m;relearning=10m;graduating=1d;max=36500d;fuzz=off;model-override=off;short-term=on;days=utc-calendar');
    expect(scheduler.version).toBe(SCHEDULER_VERSION);
  });

  it('loads one scheduler per allowed retention value (0.70–0.97)', () => {
    expect(allowedRetentionPercents()).toEqual(Array.from({ length: 28 }, (_, index) => 70 + index));
    for (const retention of [0.7, 0.85, 0.9, 0.97]) {
      expect(() => scheduler.preview({ card: scheduler.newCard(T0), now: T0, desiredRetention: retention })).not.toThrow();
    }
  });

  it('refuses retention values outside the settings contract', () => {
    const card = scheduler.newCard(T0);
    for (const retention of [0.69, 0.98, 0.905, Number.NaN]) {
      expect(() => scheduler.review({ card, rating: Rating.Good, now: T0, desiredRetention: retention })).toThrow(RangeError);
    }
  });

  it('refuses to start with another library version, model, or effective configuration', async () => {
    const loaded = await DefaultScheduler<'FSRS-6'>({ ...FSRS_CONFIG, desiredRetention: 0.9 });
    const facts = { libraryVersion: FSRSVersion, modelName: loaded.definition.model.name, config: loaded.config };
    expect(() => checkLoadedScheduler(facts, 90)).not.toThrow();
    expect(() => checkLoadedScheduler({ ...facts, libraryVersion: 'v6.0.2' }, 90)).toThrow('Expected ts-fsrs 6.0.1');
    expect(() => checkLoadedScheduler({ ...facts, modelName: 'fsrs-7' }, 90)).toThrow('fsrs-6');
    expect(() => checkLoadedScheduler(facts, 85)).toThrow('configuration');
    expect(() => checkLoadedScheduler({ ...facts, config: { ...loaded.config, enableFuzz: true } }, 90)).toThrow('configuration');
    expect(() => checkLoadedScheduler({ ...facts, config: { ...loaded.config, fractionalDays: true } }, 90)).toThrow('configuration');
  });
});

describe('new cards', () => {
  it('are deterministic and due at creation', () => {
    const card = scheduler.newCard(T0);
    expect(card).toEqual({ state: CardState.New, dueAt: T0, stability: 0, difficulty: 0, reps: 0, lapses: 0, learningStep: 0, lastReviewAt: null });
    expect(scheduler.newCard(T0)).toEqual(card);
    expect(card.dueAt).not.toBe(T0);
  });

  it('refuses an invalid creation time', () => {
    expect(() => scheduler.newCard(new Date(Number.NaN))).toThrow(RangeError);
  });
});

describe('fixed-timestamp results for every rating in every state', () => {
  it('starts from the expected states', () => {
    const { learningStep0, learningStep1, reviewCard, relearning } = states();
    expect([learningStep0.state, learningStep0.learningStep]).toEqual([CardState.Learning, 0]);
    expect([learningStep1.state, learningStep1.learningStep]).toEqual([CardState.Learning, 1]);
    expect(reviewCard.state).toBe(CardState.Review);
    expect(relearning.state).toBe(CardState.Relearning);
  });

  // Steps 1m and 10m, relearning 10m, graduating interval 1 day (D-52).
  const golden: Record<string, readonly [Expected, Expected, Expected, Expected]> = {
    fresh: [
      { state: CardState.Learning, dueAt: '2026-12-21T10:01:00.000Z', learningStep: 0, reps: 1, lapses: 0, stability: 0.212, difficulty: 6.4133 },
      { state: CardState.Learning, dueAt: '2026-12-21T10:05:30.000Z', learningStep: 0, reps: 1, lapses: 0, stability: 1.2931, difficulty: 5.11217071 },
      { state: CardState.Learning, dueAt: '2026-12-21T10:10:00.000Z', learningStep: 1, reps: 1, lapses: 0, stability: 2.3065, difficulty: 2.11810397 },
      { state: CardState.Review, dueAt: '2026-12-29T10:00:00.000Z', learningStep: 0, reps: 1, lapses: 0, stability: 8.2956, difficulty: 1 },
    ],
    learningStep0: [
      { state: CardState.Learning, dueAt: '2026-12-21T10:02:00.000Z', learningStep: 0, reps: 2, lapses: 0, stability: 0.08335672, difficulty: 8.80630447 },
      { state: CardState.Learning, dueAt: '2026-12-21T10:06:30.000Z', learningStep: 0, reps: 2, lapses: 0, stability: 0.212, difficulty: 7.60420977 },
      { state: CardState.Learning, dueAt: '2026-12-21T10:11:00.000Z', learningStep: 1, reps: 2, lapses: 0, stability: 0.24668919, difficulty: 6.40211507 },
      { state: CardState.Review, dueAt: '2026-12-22T10:01:00.000Z', learningStep: 0, reps: 2, lapses: 0, stability: 0.42437996, difficulty: 5.20002037 },
    ],
    learningStep1: [
      { state: CardState.Learning, dueAt: '2026-12-21T10:11:00.000Z', learningStep: 0, reps: 2, lapses: 0, stability: 0.77508398, difficulty: 7.39450274 },
      { state: CardState.Learning, dueAt: '2026-12-21T10:15:30.000Z', learningStep: 1, reps: 2, lapses: 0, stability: 2.3065, difficulty: 4.75285849 },
      { state: CardState.Review, dueAt: '2026-12-23T10:10:00.000Z', learningStep: 0, reps: 2, lapses: 0, stability: 2.3065, difficulty: 2.11121424 },
      { state: CardState.Review, dueAt: '2026-12-25T10:10:00.000Z', learningStep: 0, reps: 2, lapses: 0, stability: 3.94605407, difficulty: 1 },
    ],
    reviewCard: [
      { state: CardState.Relearning, dueAt: '2026-12-23T10:20:00.000Z', learningStep: 0, reps: 3, lapses: 1, stability: 0.60770166, difficulty: 7.39223814 },
      { state: CardState.Review, dueAt: '2026-12-31T10:10:00.000Z', learningStep: 0, reps: 3, lapses: 0, stability: 7.51735908, difficulty: 4.74828477 },
      { state: CardState.Review, dueAt: '2027-01-03T10:10:00.000Z', learningStep: 0, reps: 3, lapses: 0, stability: 10.97104786, difficulty: 2.1043314 },
      { state: CardState.Review, dueAt: '2027-01-11T10:10:00.000Z', learningStep: 0, reps: 3, lapses: 0, stability: 18.53433169, difficulty: 1 },
    ],
    relearning: [
      { state: CardState.Relearning, dueAt: '2026-12-23T10:30:00.000Z', learningStep: 0, reps: 4, lapses: 1, stability: 0.2229468, difficulty: 9.12807478 },
      { state: CardState.Relearning, dueAt: '2026-12-23T10:35:00.000Z', learningStep: 0, reps: 4, lapses: 1, stability: 0.60770166, difficulty: 8.25407453 },
      { state: CardState.Review, dueAt: '2026-12-24T10:20:00.000Z', learningStep: 0, reps: 4, lapses: 1, stability: 0.65979762, difficulty: 7.38007427 },
      { state: CardState.Review, dueAt: '2026-12-25T10:20:00.000Z', learningStep: 0, reps: 4, lapses: 1, stability: 1.13505133, difficulty: 6.50607402 },
    ],
  };

  for (const [name, expectedByRating] of Object.entries(golden)) {
    it(`from ${name}`, () => {
      const start = states()[name as keyof ReturnType<typeof states>];
      const preview = scheduler.preview({ card: start, now: start.dueAt, desiredRetention: RETENTION });
      for (const rating of RATINGS) {
        const expected = expectedByRating[rating - 1];
        if (!expected) {
          throw new Error('missing golden row');
        }
        const answered = scheduler.review({ card: start, rating, now: start.dueAt, desiredRetention: RETENTION });
        expectOutcome(answered.card, expected);
        expect(answered.card.lastReviewAt).toEqual(start.dueAt);
        expect(answered.reviewedAt).toEqual(start.dueAt);
        // Preview and answer are the same computation (plan 5.G).
        expect(preview[rating]).toEqual(answered);
      }
    });
  }
});

describe('time handling', () => {
  it('never dates a review before the previous one (the library would throw)', async () => {
    const learning = review(scheduler.newCard(T0), Rating.Good);
    const lastReviewAt = learning.lastReviewAt ?? T0;
    const dayBefore = new Date(lastReviewAt.getTime() - 86_400_000);

    const outcome = scheduler.review({ card: learning, rating: Rating.Good, now: dayBefore, desiredRetention: RETENTION });
    expect(outcome.reviewedAt).toEqual(lastReviewAt);
    expect(outcome).toEqual(scheduler.review({ card: learning, rating: Rating.Good, now: lastReviewAt, desiredRetention: RETENTION }));

    // Pinned library behavior the clamp exists for.
    const library = await DefaultScheduler<'FSRS-6'>({ ...FSRS_CONFIG, desiredRetention: RETENTION });
    const card = library.review({ card: library.newCard({ now: T0, cardId: 0 }), grade: 3, now: T0 }).card;
    expect(() => library.review({ card, grade: 3, now: dayBefore })).toThrow();
  });

  it('counts elapsed days by UTC calendar date (R-31)', () => {
    // Graduated at 23:58 UTC; reviewed 2 minutes later on the next UTC date
    // versus 1 minute later on the same date.
    const graduated = review(scheduler.newCard(new Date('2026-12-21T23:58:00.000Z')), Rating.Easy, new Date('2026-12-21T23:58:00.000Z'));
    const sameUtcDate = review(graduated, Rating.Good, new Date('2026-12-21T23:59:00.000Z'));
    const nextUtcDate = review(graduated, Rating.Good, new Date('2026-12-22T00:00:00.000Z'));
    expect(sameUtcDate.stability).not.toBe(nextUtcDate.stability);
  });

  it('uses the desired retention of each review', () => {
    const reviewCard = states().reviewCard;
    const low = review(reviewCard, Rating.Good, reviewCard.dueAt, 0.7);
    const high = review(reviewCard, Rating.Good, reviewCard.dueAt, 0.97);
    expect(low.dueAt.getTime()).toBeGreaterThan(high.dueAt.getTime());
  });

  it('refuses an invalid review time', () => {
    expect(() => scheduler.review({ card: scheduler.newCard(T0), rating: Rating.Good, now: new Date(Number.NaN), desiredRetention: RETENTION })).toThrow(RangeError);
  });

  it('does not share Date objects with its inputs', () => {
    const card = scheduler.newCard(T0);
    const now = new Date(T0.getTime());
    const outcome = scheduler.review({ card, rating: Rating.Good, now, desiredRetention: RETENTION });
    now.setTime(0);
    expect(outcome.reviewedAt).toEqual(T0);
    expect(outcome.card.lastReviewAt).toEqual(T0);
  });
});

describe('derived library fields', () => {
  it('derives the schedule status from the state', () => {
    expect([CardState.New, CardState.Learning, CardState.Review, CardState.Relearning].map(deriveScheduleStatus))
      .toEqual(['new', 'learning', 'review', 'learning']);
  });

  it('derives whole scheduled days from the two timestamps', () => {
    const base = scheduler.newCard(T0);
    expect(deriveScheduledDays(base)).toBe(0);
    const at = (dueAt: string) => deriveScheduledDays({ ...base, state: CardState.Review, lastReviewAt: T0, dueAt: new Date(dueAt) });
    expect(at('2026-12-21T10:10:00.000Z')).toBe(0);
    expect(at('2026-12-22T09:59:59.999Z')).toBe(0);
    expect(at('2026-12-22T10:00:00.000Z')).toBe(1);
    expect(at('2027-01-03T10:00:00.000Z')).toBe(13);
  });
});
