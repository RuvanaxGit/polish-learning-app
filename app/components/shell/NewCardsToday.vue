<template>
  <USkeleton
    v-if="status === 'loading'"
    class="h-25 rounded-2xl"
  />
  <section
    v-else-if="newCardsToday"
    class="rounded-2xl border border-primary-100 bg-primary-50/60 p-4"
    :aria-label="t.nav.newCards.heading"
    data-testid="new-cards-today"
  >
    <h2 class="mb-2 flex items-center gap-2 text-xs font-semibold uppercase text-primary-800">
      <UIcon
        name="i-lucide-sparkles"
        class="size-3.75 shrink-0"
      />
      {{ t.nav.newCards.heading }}
    </h2>
    <p class="mb-2 flex items-baseline gap-1.5 text-xs text-muted">
      <strong class="text-xl font-semibold text-highlighted tabular-nums">{{ newCardsToday.used }}</strong>
      {{ t.nav.newCards.of(newCardsToday.limit) }}
    </p>
    <!-- Repeats the text above. -->
    <UProgress
      :model-value="newCardsToday.used"
      :max="Math.max(1, newCardsToday.limit)"
      size="sm"
      :ui="{ base: 'bg-primary-100' }"
      aria-hidden="true"
    />
  </section>
</template>

<script setup lang="ts">
// The prototype's "Daily review goal" slot. It shows today's new cards, because
// review goals are not an MVP feature. Nothing is shown when the counts failed
// to load: the dashboard explains the problem.
const t = useUiStrings();
const { status, newCardsToday } = useReviewCounts();
</script>
