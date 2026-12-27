<template>
  <UBadge
    color="neutral"
    variant="outline"
    size="sm"
    class="rounded-full px-2.5"
    data-testid="archived-badge"
  >
    {{ t.vocabulary.archived }}
  </UBadge>
</template>

<script setup lang="ts">
// Shown beside the card state of an archived item (US-14).
const t = useUiStrings();
</script>
