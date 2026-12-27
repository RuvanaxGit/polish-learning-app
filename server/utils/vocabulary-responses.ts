import type { SaveVocabularyResponse, TranslationPreviewResponse, VocabularyItemDetailResponse, VocabularyItemResponse, VocabularyListResponse } from '../../shared/contracts/vocabulary';
import { cardStates } from '../../shared/contracts/vocabulary';
import type { ReviewHistoryEntry } from '../core/modules/review/index';
import type { SaveVocabularyResult, TranslationPreview, VocabularyItem, VocabularyItemDetail, VocabularyPage } from '../core/modules/vocabulary/index';

// Maps vocabulary use-case results to the HTTP contracts. Fields are copied
// explicitly so internal data (the natural key `formKey`, user ids) never
// reaches the client by accident.

const iso = (date: Date) => date.toISOString();
const isoOrNull = (date: Date | null) => (date === null ? null : date.toISOString());

export function toVocabularyItemResponse(item: VocabularyItem): VocabularyItemResponse {
  return {
    id: item.id,
    kind: item.kind,
    lexemeId: item.lexemeId,
    wordFormId: item.wordFormId,
    frontText: item.frontText,
    lemma: item.lemma,
    pos: item.pos,
    discriminator: item.discriminator,
    formTags: item.formTags === null ? null : item.formTags.map(tags => ({ ...tags })),
    translation: item.translation,
    translationLanguage: item.translationLanguage,
    translationSource: item.translationSource,
    note: item.note,
    sourceQuery: item.sourceQuery,
    version: item.version,
    archivedAt: isoOrNull(item.archivedAt),
    createdAt: iso(item.createdAt),
    updatedAt: iso(item.updatedAt),
    card: {
      id: item.card.id,
      state: cardStates[item.card.state],
      dueAt: iso(item.card.dueAt),
      reps: item.card.reps,
      lapses: item.card.lapses,
      lastReviewAt: isoOrNull(item.card.lastReviewAt),
      version: item.card.version,
      suspended: item.card.suspended,
    },
  };
}

export function toVocabularyListResponse(page: VocabularyPage): VocabularyListResponse {
  return { items: page.items.map(toVocabularyItemResponse), total: page.total };
}

export function toSaveVocabularyResponse(result: SaveVocabularyResult): SaveVocabularyResponse {
  return { items: result.items.map(saved => ({ item: toVocabularyItemResponse(saved.item), created: saved.created })) };
}

function toReviewHistoryEntry(entry: ReviewHistoryEntry) {
  return {
    reviewedAt: iso(entry.reviewedAt),
    rating: entry.rating,
    stateBefore: cardStates[entry.stateBefore],
    stateAfter: cardStates[entry.stateAfter],
    dueAfter: iso(entry.dueAfter),
    durationMs: entry.durationMs,
  };
}

export function toVocabularyItemDetailResponse(detail: VocabularyItemDetail): VocabularyItemDetailResponse {
  return { item: toVocabularyItemResponse(detail.item), reviews: detail.reviews.map(toReviewHistoryEntry) };
}

export function toTranslationPreviewResponse(preview: TranslationPreview): TranslationPreviewResponse {
  return {
    itemId: preview.itemId,
    itemVersion: preview.itemVersion,
    current: { text: preview.current.text, language: preview.current.language, source: preview.current.source },
    proposal: { text: preview.proposal.text, language: preview.proposal.language, revision: preview.proposal.revision },
    requiresOverwriteConfirmation: preview.requiresOverwriteConfirmation,
  };
}
