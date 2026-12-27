<template>
  <UCard
    :ui="{ body: 'space-y-4' }"
    data-testid="usage-card"
  >
    <template #header>
      <h2 class="font-semibold tracking-[-0.02em] text-highlighted">
        {{ t.settings.usage.heading }}
      </h2>
      <p class="mt-1 text-sm text-muted">
        {{ t.settings.usage.description }}
      </p>
    </template>

    <div
      v-if="state.kind === 'loading'"
      class="space-y-3"
    >
      <USkeleton class="h-10 w-full" />
      <USkeleton class="h-10 w-full" />
    </div>

    <UAlert
      v-else-if="state.kind === 'error'"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      :description="t.settings.usage.loadFailed"
      data-testid="usage-error"
    />

    <template v-else>
      <div
        v-for="row in rows"
        :key="row.key"
        class="space-y-1"
        :data-testid="`usage-${row.key}`"
      >
        <div class="flex flex-wrap items-baseline justify-between gap-x-2 text-sm text-default">
          <span
            :id="`${idPrefix}-${row.key}`"
            class="font-medium"
          >{{ row.label }}</span>
          <span
            class="tabular-nums"
            data-testid="usage-count"
          >{{ t.settings.usage.of(row.used, row.limit) }}</span>
        </div>
        <UProgress
          :model-value="Math.min(row.used, row.limit)"
          :max="Math.max(row.limit, 1)"
          :color="row.status ? 'warning' : 'primary'"
          :aria-labelledby="`${idPrefix}-${row.key}`"
          size="sm"
        />
        <p
          v-if="row.status"
          class="text-sm text-warning"
          data-testid="usage-status"
        >
          {{ row.status }}
        </p>
      </div>
      <p
        class="text-sm text-muted"
        data-testid="usage-tokens"
      >
        {{ t.settings.usage.tokens(state.usage.tokens.used, state.usage.tokens.limit) }}
      </p>
      <p
        class="text-sm text-muted"
        data-testid="usage-resets"
      >
        {{ t.settings.usage.resets(formatResetTime(state.usage.resetsAt, me?.settings.effectiveTimezone)) }}
      </p>
    </template>
  </UCard>
</template>

<script setup lang="ts">
import type { BucketUsage, LlmUsageResponse } from '#shared/contracts/llm-usage';

// "Today's AI usage" (US-12). Loaded in the browser; read only. `available`
// follows the API's semantics: false means a new uncached request would
// certainly be refused (limit reached, AI disabled, or budget spent). The
// global budget itself is never shown.
type State
  = | Readonly<{ kind: 'loading' }>
    | Readonly<{ kind: 'error' }>
    | Readonly<{ kind: 'ready'; usage: LlmUsageResponse }>;

const t = useUiStrings();
const { me } = useCurrentUser();
const { usage } = useDictionaryApi();
const idPrefix = useId();
const state = ref<State>({ kind: 'loading' });

function status(bucket: BucketUsage, tokens: LlmUsageResponse['tokens']): string | null {
  if (bucket.available) {
    return null;
  }
  if (bucket.used >= bucket.limit) {
    return t.settings.usage.limitReached;
  }
  if (tokens.used >= tokens.limit) {
    return t.settings.usage.tokensReached;
  }
  return t.settings.usage.unavailable;
}

const rows = computed(() => {
  if (state.value.kind !== 'ready') {
    return [];
  }
  const { lookups, details, tokens } = state.value.usage;
  return [
    { key: 'lookups', label: t.settings.usage.lookups, used: lookups.used, limit: lookups.limit, status: status(lookups, tokens) },
    { key: 'details', label: t.settings.usage.details, used: details.used, limit: details.limit, status: status(details, tokens) },
  ];
});

onMounted(async () => {
  const result = await usage();
  state.value = result.ok ? { kind: 'ready', usage: result.data } : { kind: 'error' };
});
</script>
