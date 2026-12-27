<template>
  <UCard
    :ui="{ body: 'space-y-6 py-8 sm:py-10' }"
    data-testid="review-card"
    :data-card-id="card.cardId"
  >
    <div class="space-y-2 text-center">
      <p
        class="break-words text-4xl font-semibold sm:text-5xl"
        lang="pl"
        data-testid="review-front"
      >
        {{ card.content.frontText }}
      </p>
      <p
        v-if="card.content.kind === 'form'"
        class="text-muted"
        data-testid="review-lemma"
      >
        {{ t.review.formOf }} <span lang="pl">{{ card.content.lemma }}</span>
      </p>
    </div>

    <div
      v-if="revealed"
      class="space-y-4 border-t border-default pt-6 text-center"
      data-testid="review-back"
    >
      <div class="flex flex-wrap items-center justify-center gap-2">
        <p
          class="break-words text-2xl"
          :lang="card.content.translationLanguage"
          data-testid="review-translation"
        >
          {{ card.content.translation }}
        </p>
        <!-- PRD US-08: the badge appears only when the item's language differs from the current setting. -->
        <UBadge
          v-if="currentLanguage && card.content.translationLanguage !== currentLanguage"
          color="warning"
          variant="outline"
          data-testid="review-language-badge"
        >
          {{ t.languages[card.content.translationLanguage] }}
        </UBadge>
      </div>
      <div
        v-if="card.content.formTags"
        class="flex flex-col items-center gap-2"
      >
        <DictionaryGrammarTags
          v-for="(tags, index) in card.content.formTags"
          :key="index"
          :tags="tags"
        />
      </div>
      <p
        v-if="card.content.note"
        class="mx-auto max-w-prose whitespace-pre-line break-words text-sm text-muted"
        data-testid="review-note"
      >
        <span class="sr-only">{{ t.review.note }}: </span>{{ card.content.note }}
      </p>
    </div>
  </UCard>
</template>

<script setup lang="ts">
import type { QueueCardResponse } from '#shared/contracts/review';
import type { TranslationLanguage } from '#shared/contracts/settings';

// One recognition card (D-53): the Polish text on the front, with the lemma as a
// hint on form cards; the stored translation, readings, and note on the back.
defineProps<{ card: QueueCardResponse; revealed: boolean; currentLanguage: TranslationLanguage | undefined }>();

const t = useUiStrings();
</script>
