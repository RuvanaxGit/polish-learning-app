<template>
  <UBadge
    :color="colors[state]"
    variant="soft"
    size="sm"
    class="rounded-full px-2.5 font-semibold"
    data-testid="card-state"
    :data-state="state"
  >
    {{ t.vocabulary.state[state] }}
  </UBadge>
</template>

<script setup lang="ts">
import type { CardSummaryResponse } from '#shared/contracts/vocabulary';

// The FSRS card state as stored (D-63): New, Learning, Review, Relearning.
defineProps<{ state: CardSummaryResponse['state'] }>();

const t = useUiStrings();
const colors = { new: 'neutral', learning: 'warning', review: 'primary', relearning: 'error' } as const;
</script>
