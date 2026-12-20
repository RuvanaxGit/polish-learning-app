<template>
  <UBadge
    color="neutral"
    variant="subtle"
    icon="i-lucide-sparkles"
    :title="t.dictionary.aiGeneratedHint"
    data-testid="ai-label"
  >
    {{ t.dictionary.aiGenerated }}
    <span class="sr-only">. {{ t.dictionary.aiGeneratedHint }}</span>
  </UBadge>
</template>

<script setup lang="ts">
// PRD US-04/US-05: every generated result carries a source indicator.
const t = useUiStrings();
</script>
