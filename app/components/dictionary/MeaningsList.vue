<template>
  <ol
    class="space-y-6"
    data-testid="meanings"
  >
    <li
      v-for="(meaning, index) in meanings"
      :key="index"
      class="grid grid-cols-[26px_minmax(0,1fr)] gap-2"
      data-testid="meaning"
    >
      <span
        class="text-sm font-semibold text-primary"
        aria-hidden="true"
      >{{ index + 1 }}.</span>
      <div>
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p
            class="min-w-0 break-words text-sm font-medium text-default"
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
          class="mt-1 break-words text-sm text-muted"
          :lang="language"
        >
          {{ meaning.explanation }}
        </p>
        <p class="sr-only">
          {{ t.details.examples }}
        </p>
        <ul class="mt-3 space-y-2">
          <li
            v-for="(example, exampleIndex) in meaning.examples"
            :key="exampleIndex"
            class="rounded-xl bg-slate-50 p-4"
            data-testid="example"
          >
            <p
              class="break-words text-sm font-medium text-default"
              lang="pl"
            >
              {{ example.pl }}
            </p>
            <p
              class="mt-1 break-words text-sm text-muted"
              :lang="language"
            >
              {{ example.translation }}
            </p>
          </li>
        </ul>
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
