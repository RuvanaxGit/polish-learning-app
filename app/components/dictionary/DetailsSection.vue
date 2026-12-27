<template>
  <details
    :open="open"
    class="group border-b border-default/70 last:border-0"
  >
    <summary class="flex cursor-pointer list-none items-center justify-between gap-3 rounded-md py-5 focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
      <h2 class="text-sm font-semibold text-highlighted">
        {{ title }}
      </h2>
      <UBadge
        v-if="badge"
        color="neutral"
        variant="soft"
        size="sm"
        class="mr-auto px-2.5"
      >
        {{ badge }}
      </UBadge>
      <UIcon
        name="i-lucide-chevron-down"
        class="size-4.25 shrink-0 text-dimmed transition-transform group-open:rotate-180 motion-reduce:transition-none"
      />
    </summary>
    <div class="pb-6">
      <slot />
    </div>
  </details>
</template>

<script setup lang="ts">
// One collapsible part of the details page. A native <details> instead of
// UAccordion: the title stays a heading, and the browser's "find in page" can
// open a closed section. `open` is the initial state.
const { title, badge = undefined, open = false } = defineProps<{ title: string; badge?: string; open?: boolean }>();
</script>
