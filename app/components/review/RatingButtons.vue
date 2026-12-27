<template>
  <div
    role="group"
    :aria-label="t.review.ratingsLabel"
    class="grid grid-cols-4 gap-2"
    data-testid="review-ratings"
  >
    <UButton
      v-for="preview in previews"
      :key="preview.rating"
      :color="colors[preview.rating]"
      variant="soft"
      size="lg"
      class="flex-col justify-center gap-0.5 px-1 py-3"
      :aria-label="t.review.intervalFor(t.review.ratings[preview.rating], formatInterval(t, preview.dueAt, serverNow))"
      :loading="pending === preview.rating"
      :disabled="disabled"
      :data-testid="`review-rate-${preview.rating}`"
      @click="emit('rate', preview.rating)"
    >
      <span class="font-semibold">{{ t.review.ratings[preview.rating] }}</span>
      <span
        class="text-xs tabular-nums opacity-80"
        data-testid="review-interval"
      >{{ formatInterval(t, preview.dueAt, serverNow) }}</span>
      <UKbd
        :value="String(preview.rating)"
        class="mt-1 hidden sm:inline-flex"
      />
    </UButton>
  </div>
</template>

<script setup lang="ts">
import type { QueueCardResponse } from '#shared/contracts/review';

type Rating = QueueCardResponse['previews'][number]['rating'];

// Again, Hard, Good, Easy with the server's interval previews (US-08).
defineProps<{ previews: QueueCardResponse['previews']; serverNow: string; pending: Rating | null; disabled: boolean }>();
const emit = defineEmits<{ rate: [rating: Rating] }>();

const t = useUiStrings();
const colors = { 1: 'error', 2: 'warning', 3: 'primary', 4: 'info' } as const;
</script>
