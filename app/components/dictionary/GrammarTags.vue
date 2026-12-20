<template>
  <ul
    v-if="labels.length > 0"
    class="flex flex-wrap gap-1"
    data-testid="grammar-tags"
  >
    <li
      v-for="label in labels"
      :key="label"
    >
      <UBadge
        color="primary"
        variant="soft"
        size="sm"
      >
        {{ label }}
      </UBadge>
    </li>
  </ul>
</template>

<script setup lang="ts">
import type { GrammaticalTags } from '#shared/contracts/dictionary';

const props = defineProps<{ tags: GrammaticalTags }>();
const t = useUiStrings();
const labels = computed(() => tagLabels(t, props.tags));
</script>
