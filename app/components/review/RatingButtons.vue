<template>
  <div>
    <div
      role="group"
      :aria-label="t.review.ratingsLabel"
      class="grid grid-cols-2 gap-2 sm:grid-cols-4"
      data-testid="review-ratings"
    >
      <UButton
        v-for="preview in previews"
        :key="preview.rating"
        color="neutral"
        variant="outline"
        class="relative min-h-14 flex-col justify-center gap-0.5 px-3 py-3 shadow-sm transition hover:bg-default hover:shadow-md motion-safe:hover:-translate-y-0.5"
        :class="colors[preview.rating]"
        :aria-label="t.review.intervalFor(t.review.ratings[preview.rating], formatInterval(t, preview.dueAt, serverNow))"
        :aria-busy="pending === preview.rating"
        :disabled="disabled"
        :data-testid="`review-rate-${preview.rating}`"
        @click="emit('rate', preview.rating)"
      >
        <!-- In the corner, so the buttons keep their size while an answer is sent. -->
        <UIcon
          v-if="pending === preview.rating"
          name="i-lucide-loader-circle"
          class="absolute right-2 top-2 size-4 animate-spin"
        />
        <span class="text-sm font-semibold">{{ t.review.ratings[preview.rating] }}</span>
        <span class="text-[11px] font-normal text-muted tabular-nums">
          {{ t.review.next }}:
          <span data-testid="review-interval">{{ formatInterval(t, preview.dueAt, serverNow) }}</span>
        </span>
      </UButton>
    </div>
    <p
      class="mt-4 hidden items-center justify-center gap-4 text-[11px] text-muted sm:flex"
      aria-hidden="true"
    >
      <span
        v-for="preview in previews"
        :key="preview.rating"
      >{{ preview.rating }} {{ t.review.ratings[preview.rating] }}</span>
    </p>
  </div>
</template>

<script setup lang="ts">
import type { QueueCardResponse } from '#shared/contracts/review';

type Rating = QueueCardResponse['previews'][number]['rating'];

// Again, Hard, Good, Easy with the server's interval previews (US-08), and the
// keys 1–4 below them on wider screens.
defineProps<{ previews: QueueCardResponse['previews']; serverNow: string; pending: Rating | null; disabled: boolean }>();
const emit = defineEmits<{ rate: [rating: Rating] }>();

const t = useUiStrings();
const colors = {
  1: 'text-error ring-error-200',
  2: 'text-warning ring-warning-200',
  3: 'text-primary ring-primary-200',
  4: 'text-success ring-success-200',
} as const;
</script>
