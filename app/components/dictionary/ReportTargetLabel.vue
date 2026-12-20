<template>
  <span v-if="target">
    {{ target.label }}<template v-if="target.quote">:
      <span
        class="font-medium"
        :lang="target.quote.lang"
      >“{{ target.quote.text }}”</span></template>
    <span
      v-if="reported"
      class="text-muted"
    > ({{ t.report.alreadyReported }})</span>
  </span>
</template>

<script setup lang="ts">
import type { ReportTarget } from '~/utils/report-target';

defineProps<{ target: ReportTarget | undefined; reported: boolean }>();
const t = useUiStrings();
</script>
