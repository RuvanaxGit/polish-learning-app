import { describe, expect, it } from 'vitest';
import { createFixedClock } from '../../../../../tests/support/fixed-clock';
import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors';
import { CardState, Rating } from '../domain/card-schedule';
import type { CardSchedule } from '../domain/card-schedule';
import { answerReview } from './answer-review';
import type { AnswerReviewInput } from './answer-review';
import type { CardContent, NewReview, RecordedReview, ReviewSettings, ReviewStore, Scheduler, StoredCard } from './ports';
import { getReviewQueue } from './review-queue';
import type { QueueDeps } from './review-queue';

// Decision logic with in-memory ports and a stub scheduler. Locking,
// concurrency, and SQL are covered in tests/integration/review.test.ts.

const NOW = '2026-12-21T10:00:00.000Z';
const CARD_ID = '01900000-0000-7000-8000-0000000000c1';
const REVIEW_ID = '01900000-0000-7000-8000-0000000000a1';

const newSchedule = (dueAt: Date): CardSchedule => ({ state: CardState.New, dueAt, stability: 0, difficulty: 0, reps: 0, lapses: 0, learningStep: 0, lastReviewAt: null });

/** Every rating moves the card to Learning, due `rating` minutes later. */
const scheduler: Scheduler = {
  version: 'stub',
  newCard: now => newSchedule(now),
  review: ({ card, now, rating }) => ({ rating, reviewedAt: now, card: { ...card, state: CardState.Learning, dueAt: new Date(now.getTime() + rating * 60_000), reps: card.reps + 1, lastReviewAt: now } }),
  preview: (request) => {
    const outcome = (rating: Rating) => scheduler.review({ ...request, rating });
    return { [Rating.Again]: outcome(Rating.Again), [Rating.Hard]: outcome(Rating.Hard), [Rating.Good]: outcome(Rating.Good), [Rating.Easy]: outcome(Rating.Easy) };
  },
};

const content: CardContent = { kind: 'lemma', frontText: 'pies', lemma: 'pies', formTags: null, translation: 'собака', translationLanguage: 'ru', note: null };

function setup(options: Readonly<{ card?: Partial<StoredCard>; recorded?: RecordedReview; introduced?: number; settings?: Partial<ReviewSettings>; due?: StoredCard[]; fresh?: StoredCard[]; withContent?: boolean }> = {}) {
  const clock = createFixedClock(NOW);
  const calls: string[] = [];
  const saved: NewReview[] = [];
  const card: StoredCard = { id: CARD_ID, vocabularyItemId: 'item-1', version: 1, suspended: false, createdAt: clock.now(), schedule: newSchedule(clock.now()), ...options.card };
  const store: ReviewStore = {
    answerTransaction: async (_userId, work) => work({
      findReview: async () => options.recorded ?? null,
      lockCard: async (cardId) => {
        calls.push('lock');
        return cardId === CARD_ID ? card : null;
      },
      countIntroductions: async () => {
        calls.push('introductions');
        return options.introduced ?? 0;
      },
      saveReview: async (review) => {
        saved.push(review);
      },
    }),
    counts: async () => ({ due: 0, learning: 0, nextDueAt: null }),
    countIntroductions: async () => options.introduced ?? 0,
    dueCards: async (_userId, _now, limit) => (options.due ?? []).slice(0, limit),
    newCards: async (_userId, limit) => {
      calls.push(`new ${limit}`);
      return (options.fresh ?? []).slice(0, limit);
    },
    itemHistory: async () => [],
  };
  const deps: QueueDeps = {
    store,
    content: { contentFor: async (_userId, ids) => new Map(options.withContent === false ? [] : ids.map(id => [id, content])) },
    settings: async () => ({ effectiveTimezone: 'Europe/Warsaw', dailyNewLimit: 20, desiredRetention: 0.9, ...options.settings }),
    loadScheduler: async () => scheduler,
    clock,
  };
  const input = (overrides: Partial<AnswerReviewInput> = {}): AnswerReviewInput => ({ userId: 'u1', clientReviewId: REVIEW_ID, cardId: CARD_ID, expectedVersion: 1, rating: Rating.Good, durationMs: null, ...overrides });
  return { answer: answerReview(deps), queue: getReviewQueue(deps), calls, saved, clock, input, card };
}

describe('answerReview', () => {
  it('validates the submission before opening the transaction', async () => {
    const { answer, input, calls } = setup();
    for (const bad of [{ clientReviewId: 'x' }, { expectedVersion: 0 }, { rating: 5 as Rating }, { durationMs: -1 }, { queueLimit: 51 }]) {
      await expect(answer(input(bad))).rejects.toThrow(ValidationError);
    }
    expect(calls).toEqual([]);
  });

  it('replays an equal submission before looking at the card, and refuses a reused id', async () => {
    const recorded: RecordedReview = { cardId: CARD_ID, rating: Rating.Good, reviewedVersion: 1, stateAfter: CardState.Learning, dueAfter: new Date(NOW), reviewedAt: new Date(NOW) };
    const { answer, input, calls, saved } = setup({ recorded, card: { suspended: true } });
    expect((await answer(input({ durationMs: 5 }))).review).toEqual({ ...recorded, replayed: true });
    await expect(answer(input({ rating: Rating.Easy }))).rejects.toMatchObject({ code: 'review_id_reused' });
    expect(calls).not.toContain('lock');
    expect(saved).toEqual([]);
  });

  it('checks the card in order: missing, suspended, version, due, new-card limit', async () => {
    const later = new Date(Date.parse(NOW) + 1);
    await expect(setup().answer(setup().input({ cardId: '01900000-0000-7000-8000-0000000000ff' }))).rejects.toThrow(NotFoundError);
    const cases: [Parameters<typeof setup>[0], string][] = [
      [{ card: { suspended: true, version: 9 } }, 'card_suspended'],
      [{ card: { version: 2, schedule: newSchedule(later) } }, 'card_changed'],
      [{ card: { schedule: newSchedule(later) } }, 'card_not_due'],
      [{ introduced: 20 }, 'new_limit_reached'],
    ];
    for (const [options, code] of cases) {
      const { answer, input, saved } = setup(options);
      await expect(answer(input())).rejects.toMatchObject({ code });
      expect(saved).toEqual([]);
    }
  });

  it('records the scheduled outcome on the locked version and returns the queue', async () => {
    const { answer, input, saved, clock } = setup({ fresh: [] });
    const result = await answer(input({ durationMs: 1200 }));
    expect(result.review).toEqual({ cardId: CARD_ID, rating: Rating.Good, reviewedVersion: 1, stateAfter: CardState.Learning, dueAfter: new Date(Date.parse(NOW) + 3 * 60_000), reviewedAt: clock.now(), replayed: false });
    expect(saved).toMatchObject([{ clientReviewId: REVIEW_ID, desiredRetention: 0.9, durationMs: 1200, schedulerVersion: 'stub', card: { version: 1 } }]);
    expect(result.queue?.counts).toEqual({ due: 0, learning: 0, newRemaining: 20 });
  });

  it('answers a due card with an unresolvable zone, without a queue; new cards are refused (D-60)', async () => {
    const zone = { settings: { effectiveTimezone: 'Mars/Olympus_Mons' } };
    const due = setup({ ...zone, card: { schedule: { ...newSchedule(new Date(NOW)), state: CardState.Review, stability: 3, difficulty: 5, reps: 2, lastReviewAt: new Date(Date.parse(NOW) - 86_400_000) } } });
    const result = await due.answer(due.input());
    expect([result.review.replayed, result.queue, due.calls]).toEqual([false, null, ['lock']]);

    const fresh = setup(zone);
    await expect(fresh.answer(fresh.input())).rejects.toThrow(ConflictError);
  });
});

describe('getReviewQueue', () => {
  const stored = (id: string, state: CardState): StoredCard => ({ id, vocabularyItemId: `item-${id}`, version: 1, suspended: false, createdAt: new Date(NOW), schedule: { ...newSchedule(new Date(NOW)), state } });

  it('fills the rest of the limit with new cards up to the remaining daily slots', async () => {
    const due = [stored('d1', CardState.Review)];
    const fresh = [stored('n1', CardState.New), stored('n2', CardState.New), stored('n3', CardState.New)];
    const { queue, calls } = setup({ due, fresh, introduced: 18 });

    const result = await queue('u1', 10);
    expect(result.cards.map(card => card.cardId)).toEqual(['d1', 'n1', 'n2']);
    expect(result.counts.newRemaining).toBe(2);
    expect(result.cards[0]!.previews.map(preview => preview.rating)).toEqual([1, 2, 3, 4]);
    expect(calls).toEqual(['new 2']);
  });

  it('never reports a negative remainder, skips cards without content, and returns counts only for limit 0', async () => {
    const { queue, calls } = setup({ introduced: 25, due: [stored('d1', CardState.Review)], withContent: false });
    const result = await queue('u1');
    expect([result.counts.newRemaining, result.cards]).toEqual([0, []]);
    expect((await queue('u1', 0)).cards).toEqual([]);
    expect(calls).toEqual([]);
  });
});
