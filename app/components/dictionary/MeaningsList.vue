<template>
  <ol
    class="space-y-5"
    data-testid="meanings"
  >
    <li
      v-for="(meaning, index) in meanings"
      :key="index"
      class="flex gap-3"
      data-testid="meaning"
    >
      <span
        class="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary"
        aria-hidden="true"
      >{{ index + 1 }}</span>
      <div class="min-w-0 flex-1 space-y-2">
        <div class="flex flex-wrap items-center gap-2">
          <p
            class="break-words text-lg font-medium"
            :lang="language"
          >
            {{ meaning.translation }}
          </p>
          <UBadge
            v-if="meaning.register && meaning.register !== 'neutral'"
            color="neutral"
            variant="outline"
            size="sm"
          >
            {{ t.details.register[meaning.register] }}
          </UBadge>
        </div>
        <p
          v-if="meaning.explanation"
          class="break-words text-sm text-muted"
          :lang="language"
        >
          {{ meaning.explanation }}
        </p>
        <div>
          <p class="sr-only">
            {{ t.details.examples }}
          </p>
          <ul class="space-y-2 border-l-2 border-default pl-3">
            <li
              v-for="(example, exampleIndex) in meaning.examples"
              :key="exampleIndex"
              data-testid="example"
            >
              <p
                class="break-words"
                lang="pl"
              >
                {{ example.pl }}
              </p>
              <p
                class="break-words text-sm text-muted"
                :lang="language"
              >
                {{ example.translation }}
              </p>
            </li>
          </ul>
        </div>
      </div>
    </li>
  </ol>
</template>

<script setup lang="ts">
import type { DetailsMeaning } from '#shared/contracts/details';
import type { TranslationLanguage } from '#shared/contracts/settings';

defineProps<{ meanings: readonly DetailsMeaning[]; language: TranslationLanguage }>();
const t = useUiStrings();
</script>
