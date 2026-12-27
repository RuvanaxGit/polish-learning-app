<template>
  <!-- Fills the screen on mobile, so the button and the ratings stay in reach of the thumb. -->
  <UCard
    :ui="{
      root: ['flex flex-1 flex-col shadow-[0_16px_45px_rgba(15,23,42,.08)] transition-shadow sm:rounded-[26px] lg:min-h-[390px] lg:flex-none', revealed ? 'ring-primary-200' : ''],
      body: 'flex flex-1 flex-col items-center justify-center p-4 text-center sm:p-8 lg:p-10',
      footer: 'shrink-0 p-4 sm:p-6',
    }"
    data-testid="review-card"
    :data-card-id="card.cardId"
  >
    <p
      class="max-w-full break-words text-[30px]/tight font-semibold tracking-[-0.045em] text-highlighted sm:text-5xl/tight"
      lang="pl"
      data-testid="review-front"
    >
      {{ card.content.frontText }}
    </p>
    <p
      v-if="card.content.kind === 'form'"
      class="mt-2 max-w-full break-words text-sm text-muted sm:text-base"
      data-testid="review-lemma"
    >
      {{ t.review.formOf }} <span lang="pl">{{ card.content.lemma }}</span>
    </p>
    <p
      v-if="!revealed"
      class="mt-4 text-sm text-muted"
    >
      {{ t.review.recall(t.languages[card.content.translationLanguage]) }}
    </p>

    <div
      v-else
      class="mt-4 w-full animate-reveal border-t border-default/70 pt-4 sm:mt-6 sm:pt-5"
      data-testid="review-back"
    >
      <div class="flex flex-wrap items-center justify-center gap-2">
        <p
          class="min-w-0 break-words text-xl font-medium text-primary-700 sm:text-2xl"
          :lang="card.content.translationLanguage"
          data-testid="review-translation"
        >
          {{ card.content.translation }}
        </p>
        <!-- PRD US-08: the badge appears only when the item's language differs from the current setting. -->
        <UBadge
          v-if="currentLanguage && card.content.translationLanguage !== currentLanguage"
          color="warning"
          variant="soft"
          size="sm"
          data-testid="review-language-badge"
        >
          {{ t.languages[card.content.translationLanguage] }}
        </UBadge>
      </div>
      <div
        v-if="card.content.formTags"
        class="mt-4 flex flex-col items-center gap-2"
      >
        <DictionaryGrammarTags
          v-for="(tags, index) in card.content.formTags"
          :key="index"
          :tags="tags"
          class="justify-center"
        />
      </div>
      <p
        v-if="card.content.note"
        class="mx-auto mt-4 max-w-lg whitespace-pre-line break-words rounded-xl bg-slate-50 p-3 text-left text-sm text-default sm:mt-5 sm:p-4"
        data-testid="review-note"
      >
        <span class="sr-only">{{ t.review.note }}: </span>{{ card.content.note }}
      </p>
    </div>

    <template
      v-if="!revealed"
      #footer
    >
      <slot name="action" />
    </template>
  </UCard>
</template>

<script setup lang="ts">
import type { QueueCardResponse } from '#shared/contracts/review';
import type { TranslationLanguage } from '#shared/contracts/settings';

// One recognition card (D-53): the Polish text on the front, with the lemma as a
// hint on form cards; the stored translation, readings, and note on the back.
// The `action` slot is the button that turns the card over.
defineProps<{ card: QueueCardResponse; revealed: boolean; currentLanguage: TranslationLanguage | undefined }>();

const t = useUiStrings();
</script>
