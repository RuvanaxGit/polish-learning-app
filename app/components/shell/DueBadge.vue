<template>
  <span
    v-if="due > 0"
    data-testid="nav-due"
  >
    <span aria-hidden="true">{{ due > 99 ? '99+' : due }}</span>
    <span class="sr-only">{{ t.nav.due(due) }}</span>
  </span>
</template>

<script setup lang="ts">
// Review cards due now, the same number as "Due" on the review page.
const t = useUiStrings();
const { counts } = useReviewCounts();
const due = computed(() => counts.value?.due ?? 0);
</script>
