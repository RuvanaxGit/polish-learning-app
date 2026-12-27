import type { AnswerReviewResponse, ReviewQueueResponse } from '../../shared/contracts/review';
import { cardStates } from '../../shared/contracts/vocabulary';
import type { AnswerReviewResult, ReviewQueue } from '../core/modules/review/index';

// Maps review use-case results to the HTTP contracts, field by field.

export function toReviewQueueResponse(queue: ReviewQueue): ReviewQueueResponse {
  return {
    now: queue.now.toISOString(),
    counts: { due: queue.counts.due, learning: queue.counts.learning, newRemaining: queue.counts.newRemaining },
    cards: queue.cards.map(card => ({
      cardId: card.cardId,
      vocabularyItemId: card.vocabularyItemId,
      version: card.version,
      state: cardStates[card.state],
      dueAt: card.dueAt.toISOString(),
      content: {
        kind: card.content.kind,
        frontText: card.content.frontText,
        lemma: card.content.lemma,
        formTags: card.content.formTags === null ? null : card.content.formTags.map(tags => ({ ...tags })),
        translation: card.content.translation,
        translationLanguage: card.content.translationLanguage,
        note: card.content.note,
      },
      previews: card.previews.map(preview => ({ rating: preview.rating, dueAt: preview.dueAt.toISOString(), state: cardStates[preview.state] })),
    })),
    nextDueAt: queue.nextDueAt === null ? null : queue.nextDueAt.toISOString(),
  };
}

export function toAnswerReviewResponse(result: AnswerReviewResult): AnswerReviewResponse {
  const { review } = result;
  return {
    review: {
      cardId: review.cardId,
      rating: review.rating,
      reviewedVersion: review.reviewedVersion,
      stateAfter: cardStates[review.stateAfter],
      dueAfter: review.dueAfter.toISOString(),
      reviewedAt: review.reviewedAt.toISOString(),
      replayed: review.replayed,
    },
    queue: result.queue === null ? null : toReviewQueueResponse(result.queue),
  };
}
