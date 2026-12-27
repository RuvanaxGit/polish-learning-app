import { isDeepStrictEqual } from 'node:util';
import { DefaultScheduler, FSRSVersion, Rating as FsrsRating, State as FsrsState } from 'ts-fsrs';
import type { DefaultSchedulerCard, DefaultSchedulerCardInput, Grade } from 'ts-fsrs';
import { DESIRED_RETENTION_MAX, DESIRED_RETENTION_MIN } from '../../../../../shared/contracts/settings';
import type { Scheduler, ScheduleRequest, ReviewOutcome } from '../application/ports';
import { CardState, RATINGS, Rating } from '../domain/card-schedule';
import type { CardSchedule } from '../domain/card-schedule';

// The only module that knows ts-fsrs (D-52; lint restricts the import here).
// Library types never leave this file: the port speaks CardSchedule.

/** Exact pin (package.json); checked against the loaded library at startup. */
export const TS_FSRS_VERSION = '6.0.1';

/**
 * FSRS-6 default weights of ts-fsrs 6.0.1, pinned here so a library update
 * cannot change them silently (a unit test compares them with the library's).
 */
export const FSRS6_DEFAULT_WEIGHTS: readonly number[] = Object.freeze([
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796,
  1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
]);

/**
 * The approved scheduling configuration (D-52). Every option is passed
 * explicitly; `fractionalDays` cannot be passed (the library derives it from the
 * model) and is verified instead.
 */
export const FSRS_CONFIG = Object.freeze({
  version: 'FSRS-6',
  weights: FSRS6_DEFAULT_WEIGHTS,
  enableShortTerm: true,
  learningSteps: Object.freeze(['1m', '10m'] as const),
  relearningSteps: Object.freeze(['10m'] as const),
  graduatingInterval: 1,
  allowModelOverride: false,
  enableFuzz: false,
  maximumInterval: 36_500,
  clearStatsOnForget: true,
});

/** Stored on every card and review log; changes whenever the library or configuration does. */
export const SCHEDULER_VERSION = [
  `ts-fsrs@${TS_FSRS_VERSION}`,
  FSRS_CONFIG.version,
  'weights=fsrs6-default',
  `learning=${FSRS_CONFIG.learningSteps.join(',')}`,
  `relearning=${FSRS_CONFIG.relearningSteps.join(',')}`,
  `graduating=${FSRS_CONFIG.graduatingInterval}d`,
  `max=${FSRS_CONFIG.maximumInterval}d`,
  `fuzz=${FSRS_CONFIG.enableFuzz ? 'on' : 'off'}`,
  `model-override=${FSRS_CONFIG.allowModelOverride ? 'on' : 'off'}`,
  `short-term=${FSRS_CONFIG.enableShortTerm ? 'on' : 'off'}`,
  'days=utc-calendar',
].join(';');

/**
 * ts-fsrs requires a card id; it only seeds the fuzz factor, and fuzz is off.
 * A constant keeps card creation deterministic (the library would otherwise
 * generate a random UUID) and keeps the id out of the stored representation.
 */
const LIBRARY_CARD_ID = 0;
const MS_PER_DAY = 86_400_000;
const FSRS6_MODEL_NAME = 'fsrs-6';

type FsrsScheduler = Awaited<ReturnType<typeof DefaultScheduler<'FSRS-6'>>>;
type FsrsCardInput = DefaultSchedulerCardInput<'FSRS-6'>;
type FsrsCard = DefaultSchedulerCard<'FSRS-6'>;
type ScheduleStatus = 'new' | 'learning' | 'review';

/** Retention values the settings contract allows, as whole percentages (70..97). */
export function allowedRetentionPercents(): number[] {
  const percents: number[] = [];
  for (let percent = Math.round(DESIRED_RETENTION_MIN * 100); percent <= Math.round(DESIRED_RETENTION_MAX * 100); percent++) {
    percents.push(percent);
  }
  return percents;
}

function retentionPercent(desiredRetention: number): number {
  const percent = Math.round(desiredRetention * 100);
  if (!Number.isFinite(desiredRetention) || Math.abs(desiredRetention * 100 - percent) > 1e-9) {
    throw new RangeError('Desired retention must have at most two decimal places');
  }
  return percent;
}

function toLibraryState(state: CardState): FsrsState {
  switch (state) {
    case CardState.New:
      return FsrsState.New;
    case CardState.Learning:
      return FsrsState.Learning;
    case CardState.Review:
      return FsrsState.Review;
    case CardState.Relearning:
      return FsrsState.Relearning;
  }
}

function fromLibraryState(state: FsrsState): CardState {
  switch (state) {
    case FsrsState.New:
      return CardState.New;
    case FsrsState.Learning:
      return CardState.Learning;
    case FsrsState.Review:
      return CardState.Review;
    case FsrsState.Relearning:
      return CardState.Relearning;
  }
  throw new RangeError(`Unknown FSRS state ${String(state)}`);
}

function toLibraryGrade(rating: Rating): Grade {
  switch (rating) {
    case Rating.Again:
      return FsrsRating.Again;
    case Rating.Hard:
      return FsrsRating.Hard;
    case Rating.Good:
      return FsrsRating.Good;
    case Rating.Easy:
      return FsrsRating.Easy;
  }
}

/**
 * `scheduleStatus` is not stored: the library sets it together with the state
 * ('learning' for Learning and Relearning). Proven by the round-trip tests and
 * re-checked on every result (`checkDerivedFields`).
 */
export function deriveScheduleStatus(state: CardState): ScheduleStatus {
  switch (state) {
    case CardState.New:
      return 'new';
    case CardState.Learning:
    case CardState.Relearning:
      return 'learning';
    case CardState.Review:
      return 'review';
  }
}

/**
 * `scheduledDays` is not stored: with whole-day scheduling the library sets
 * `dueAt = lastReviewAt + days` and stores `floor(days)`. Proven by the
 * round-trip tests and re-checked on every result.
 */
export function deriveScheduledDays(card: CardSchedule): number {
  if (card.lastReviewAt === null) {
    return 0;
  }
  return Math.max(0, Math.floor((card.dueAt.getTime() - card.lastReviewAt.getTime()) / MS_PER_DAY));
}

/** Our stored representation → the library's card input. */
export function toLibraryCard(card: CardSchedule): FsrsCardInput {
  return {
    stability: card.stability,
    difficulty: card.difficulty,
    state: toLibraryState(card.state),
    scheduleStatus: deriveScheduleStatus(card.state),
    dueAt: new Date(card.dueAt.getTime()),
    lastReviewAt: card.lastReviewAt === null ? null : new Date(card.lastReviewAt.getTime()),
    cardId: LIBRARY_CARD_ID,
    reps: card.reps,
    lapses: card.lapses,
    scheduledDays: deriveScheduledDays(card),
    learningStep: card.learningStep,
  };
}

/** The library's card → our stored representation (copies; no shared Date objects). */
export function fromLibraryCard(card: FsrsCard): CardSchedule {
  return {
    state: fromLibraryState(card.state),
    dueAt: new Date(card.dueAt.getTime()),
    stability: card.stability,
    difficulty: card.difficulty,
    reps: card.reps,
    lapses: card.lapses,
    learningStep: card.learningStep,
    lastReviewAt: card.lastReviewAt === null ? null : new Date(card.lastReviewAt.getTime()),
  };
}

/**
 * Fails loudly if the library ever produces a card our stored form cannot
 * reproduce, instead of silently storing a lossy schedule (R-29).
 */
function checkDerivedFields(library: FsrsCard, card: CardSchedule): void {
  if (deriveScheduleStatus(card.state) !== library.scheduleStatus || deriveScheduledDays(card) !== library.scheduledDays) {
    throw new Error('FSRS result is not representable by the stored card fields');
  }
}

function toCardSchedule(library: FsrsCard): CardSchedule {
  const card = fromLibraryCard(library);
  checkDerivedFields(library, card);
  return card;
}

/** A review is never dated before the previous one: ts-fsrs throws when elapsed days are negative. */
function scheduleTime(card: CardSchedule, now: Date): Date {
  const time = now.getTime();
  if (Number.isNaN(time)) {
    throw new RangeError('Invalid review time');
  }
  const last = card.lastReviewAt?.getTime();
  return new Date(last !== undefined && last > time ? last : time);
}

function expectedConfig(percent: number): Record<string, unknown> {
  const retention = percent / 100;
  return {
    weights: [...FSRS_CONFIG.weights],
    enableShortTerm: FSRS_CONFIG.enableShortTerm,
    numRelearningSteps: FSRS_CONFIG.relearningSteps.length,
    fractionalDays: false,
    desiredRetention: { 1: retention, 2: retention, 3: retention, 4: retention },
    enableFuzz: FSRS_CONFIG.enableFuzz,
    maximumInterval: FSRS_CONFIG.maximumInterval,
    clearStatsOnForget: FSRS_CONFIG.clearStatsOnForget,
    learningSteps: [...FSRS_CONFIG.learningSteps],
    relearningSteps: [...FSRS_CONFIG.relearningSteps],
    graduatingInterval: FSRS_CONFIG.graduatingInterval,
    allowModelOverride: FSRS_CONFIG.allowModelOverride,
  };
}

const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

/** What the startup check compares; exported for its unit test. */
export type LoadedSchedulerFacts = Readonly<{ libraryVersion: string; modelName: unknown; config: unknown }>;

/** Throws unless the loaded library, model, and effective configuration are exactly the approved ones. */
export function checkLoadedScheduler(facts: LoadedSchedulerFacts, percent: number): void {
  if (facts.libraryVersion !== `v${TS_FSRS_VERSION}`) {
    throw new Error(`Expected ts-fsrs ${TS_FSRS_VERSION}, loaded ${facts.libraryVersion}`);
  }
  if (facts.modelName !== FSRS6_MODEL_NAME) {
    throw new Error(`Expected the ${FSRS6_MODEL_NAME} model, loaded ${String(facts.modelName)}`);
  }
  if (!isDeepStrictEqual(plain(facts.config), plain(expectedConfig(percent)))) {
    throw new Error('The effective FSRS configuration differs from the approved configuration');
  }
}

class TsFsrsScheduler implements Scheduler {
  readonly version = SCHEDULER_VERSION;

  constructor(private readonly byPercent: ReadonlyMap<number, FsrsScheduler>) {}

  private schedulerFor(desiredRetention: number): FsrsScheduler {
    const scheduler = this.byPercent.get(retentionPercent(desiredRetention));
    if (!scheduler) {
      throw new RangeError('Desired retention is outside the allowed range');
    }
    return scheduler;
  }

  newCard(now: Date): CardSchedule {
    if (Number.isNaN(now.getTime())) {
      throw new RangeError('Invalid card creation time');
    }
    // Retention does not affect a new card; any configured instance will do.
    const scheduler = this.schedulerFor(DESIRED_RETENTION_MIN);
    return toCardSchedule(scheduler.newCard({ now: new Date(now.getTime()), cardId: LIBRARY_CARD_ID }));
  }

  preview({ card, now, desiredRetention }: ScheduleRequest): Readonly<Record<Rating, ReviewOutcome>> {
    const scheduler = this.schedulerFor(desiredRetention);
    const at = scheduleTime(card, now);
    const byGrade = new Map<number, FsrsCard>();
    for (const item of scheduler.preview({ card: toLibraryCard(card), now: at })) {
      byGrade.set(item.grade, item.card);
    }
    const outcome = (rating: Rating): ReviewOutcome => {
      const result = byGrade.get(toLibraryGrade(rating));
      if (!result) {
        throw new Error(`FSRS preview has no result for rating ${rating}`);
      }
      return { rating, reviewedAt: new Date(at.getTime()), card: toCardSchedule(result) };
    };
    const [again, hard, good, easy] = RATINGS.map(outcome);
    if (!again || !hard || !good || !easy) {
      throw new Error('FSRS preview is incomplete');
    }
    return { [Rating.Again]: again, [Rating.Hard]: hard, [Rating.Good]: good, [Rating.Easy]: easy };
  }

  review({ card, now, desiredRetention, rating }: ScheduleRequest & Readonly<{ rating: Rating }>): ReviewOutcome {
    const scheduler = this.schedulerFor(desiredRetention);
    const at = scheduleTime(card, now);
    const result = scheduler.review({ card: toLibraryCard(card), grade: toLibraryGrade(rating), now: at });
    return { rating, reviewedAt: new Date(at.getTime()), card: toCardSchedule(result.card) };
  }
}

/**
 * Loads FSRS-6 once per allowed retention value (the library fixes retention
 * per scheduler instance and creates instances asynchronously), verifies each,
 * and returns a synchronous Scheduler. Called at server start (plan 4.1).
 */
export async function loadTsFsrsScheduler(): Promise<Scheduler> {
  const entries = await Promise.all(allowedRetentionPercents().map(async (percent) => {
    const scheduler = await DefaultScheduler<'FSRS-6'>({
      version: FSRS_CONFIG.version,
      weights: FSRS_CONFIG.weights,
      enableShortTerm: FSRS_CONFIG.enableShortTerm,
      desiredRetention: percent / 100,
      learningSteps: FSRS_CONFIG.learningSteps,
      relearningSteps: FSRS_CONFIG.relearningSteps,
      graduatingInterval: FSRS_CONFIG.graduatingInterval,
      allowModelOverride: FSRS_CONFIG.allowModelOverride,
      enableFuzz: FSRS_CONFIG.enableFuzz,
      maximumInterval: FSRS_CONFIG.maximumInterval,
      clearStatsOnForget: FSRS_CONFIG.clearStatsOnForget,
    });
    checkLoadedScheduler({ libraryVersion: FSRSVersion, modelName: scheduler.definition.model.name, config: scheduler.config }, percent);
    return [percent, scheduler] as const;
  }));
  return new TsFsrsScheduler(new Map(entries));
}
