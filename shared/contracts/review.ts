import { z } from 'zod';
import { grammaticalTagsSchema } from './dictionary';
import { translationLanguageSchema } from './settings';
import { cardStateSchema, itemKinds, ratingSchema } from './vocabulary';

// HTTP contracts of the review endpoints (Phase 4 step 4.6; D-55, D-62, plan
// 5.C). The client draws the review screen only from `queue`; `review` in an
// answer is a historical record, never card state.

export const REVIEW_QUEUE_MAX_LIMIT = 50;
/** A day; longer durations are not plausible answer times. */
export const REVIEW_DURATION_MAX_MS = 86_400_000;
const MAX_VERSION = 2_147_483_647;
const MAX_FORM_READINGS = 16;

const isoDate = z.iso.datetime();
const versionSchema = z.int().min(1).max(MAX_VERSION);

// ---------------------------------------------------------------------------
// GET /api/review/queue

/** `limit=0` returns the counts only, for the dashboard (D-62). Default 10. */
export const reviewQueueQuerySchema = z.object({
  limit: z.coerce.number().int().min(0).max(REVIEW_QUEUE_MAX_LIMIT).optional(),
}).strict();

export type ReviewQueueQuery = z.infer<typeof reviewQueueQuerySchema>;

export const intervalPreviewSchema = z.object({
  rating: ratingSchema,
  /** The interval to show is `dueAt − now` of the queue. */
  dueAt: isoDate,
  state: cardStateSchema,
}).strict();

export const queueCardSchema = z.object({
  cardId: z.uuid(),
  vocabularyItemId: z.uuid(),
  /** Send as `expectedVersion`; ignore entries with a lower version than already seen. */
  version: versionSchema,
  state: cardStateSchema,
  dueAt: isoDate,
  content: z.object({
    kind: z.enum(itemKinds),
    frontText: z.string().min(1),
    /** Shown as a hint on form cards (`psa` → from `pies`). */
    lemma: z.string().min(1),
    formTags: z.array(grammaticalTagsSchema.strict()).min(1).max(MAX_FORM_READINGS).nullable(),
    translation: z.string().min(1),
    translationLanguage: translationLanguageSchema,
    note: z.string().nullable(),
  }).strict(),
  /** One entry per rating, 1 to 4. */
  previews: z.array(intervalPreviewSchema).length(4),
}).strict();

export const reviewQueueResponseSchema = z.object({
  /** The server's time: wait for learning cards against it, not the client clock. */
  now: isoDate,
  /** Active cards only; suspended cards and archived items are never counted (D-62). */
  counts: z.object({
    /** Review cards due now. */
    due: z.int().min(0),
    /** Learning and Relearning cards, due now or later. */
    learning: z.int().min(0),
    /** Daily new-card limit minus today's introductions, never negative. */
    newRemaining: z.int().min(0),
  }).strict(),
  /** US-08 order: due learning and relearning, due review, then new cards. */
  cards: z.array(queueCardSchema).max(REVIEW_QUEUE_MAX_LIMIT),
  /** For "All done for now": when the next card becomes due. */
  nextDueAt: isoDate.nullable(),
}).strict();

export type QueueCardResponse = z.infer<typeof queueCardSchema>;
export type ReviewQueueResponse = z.infer<typeof reviewQueueResponseSchema>;

// ---------------------------------------------------------------------------
// POST /api/review/answers

/**
 * One `clientReviewId` per shown card, reused on retry. With card, expected
 * version, and rating it identifies the submission (D-55): an equal replay
 * returns the recorded outcome with `replayed: true`.
 */
export const answerReviewRequestSchema = z.object({
  clientReviewId: z.uuid(),
  cardId: z.uuid(),
  expectedVersion: versionSchema,
  rating: ratingSchema,
  durationMs: z.int().min(0).max(REVIEW_DURATION_MAX_MS).optional(),
}).strict();

export type AnswerReviewRequest = z.input<typeof answerReviewRequestSchema>;

export const answerReviewResponseSchema = z.object({
  review: z.object({
    cardId: z.uuid(),
    rating: ratingSchema,
    reviewedVersion: versionSchema,
    stateAfter: cardStateSchema,
    dueAfter: isoDate,
    reviewedAt: isoDate,
    replayed: z.boolean(),
  }).strict(),
  /** The queue after the review; null only when the stored time zone no longer resolves (D-60). */
  queue: reviewQueueResponseSchema.nullable(),
}).strict();

export type AnswerReviewResponse = z.infer<typeof answerReviewResponseSchema>;
