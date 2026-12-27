<template>
  <ul class="flex flex-wrap gap-2">
    <li
      v-for="label in labels"
      :key="label"
    >
      <UBadge
        color="neutral"
        variant="soft"
        size="sm"
        class="px-2.5"
      >
        {{ label }}
      </UBadge>
    </li>
  </ul>
</template>

<script setup lang="ts">
import type { LexemeSummary } from '#shared/contracts/dictionary-api';

// Part of speech, and gender or aspect where the word has one.
const props = defineProps<{ lexeme: Pick<LexemeSummary, 'pos' | 'discriminator'> }>();
const t = useUiStrings();
const labels = computed(() => [t.grammar.pos[props.lexeme.pos], t.grammar.discriminator[props.lexeme.discriminator]].filter(label => label !== ''));
</script>
