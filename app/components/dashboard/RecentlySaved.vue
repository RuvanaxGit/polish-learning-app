<template>
  <section
    aria-labelledby="recently-saved-heading"
    data-testid="recently-saved"
  >
    <div class="mb-4 flex items-end justify-between gap-4">
      <div>
        <h2
          id="recently-saved-heading"
          class="text-lg font-semibold tracking-[-0.02em] text-highlighted"
        >
          {{ t.dashboard.recent.heading }}
        </h2>
        <p
          v-if="saved && saved.total > 0"
          class="mt-1 text-xs text-muted"
          data-testid="recently-saved-total"
        >
          {{ t.vocabulary.list.count(saved.total) }}
        </p>
      </div>
      <ULink
        v-if="saved && saved.total > 0"
        to="/vocabulary"
        class="rounded-sm py-1 text-xs font-semibold text-primary hover:text-primary-800"
        data-testid="recently-saved-all"
      >
        {{ t.dashboard.recent.viewAll }}
      </ULink>
    </div>

    <UAlert
      v-if="failed"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      :description="t.vocabulary.list.loadFailed"
      :actions="[{ label: t.vocabulary.list.tryAgain, color: 'neutral', variant: 'outline', onClick: () => void load() }]"
      data-testid="recently-saved-error"
    />

    <USkeleton
      v-else-if="!saved"
      class="h-54 rounded-2xl"
      :aria-label="t.dashboard.recent.loading"
      aria-busy="true"
      data-testid="recently-saved-loading"
    />

    <div
      v-else-if="saved.total === 0"
      class="rounded-2xl border border-dashed border-default px-5 py-8 text-center"
      data-testid="recently-saved-empty"
    >
      <p class="text-sm font-semibold text-highlighted">
        {{ t.vocabulary.list.empty }}
      </p>
      <p class="mt-1 text-sm text-muted">
        {{ t.vocabulary.list.emptyHelp }}
      </p>
    </div>

    <ul
      v-else
      class="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-default/80 bg-default"
    >
      <li
        v-for="item in saved.items"
        :key="item.id"
      >
        <NuxtLink
          :to="`/vocabulary/${item.id}`"
          class="flex items-center gap-4 p-4 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:px-5"
          data-testid="recently-saved-item"
        >
          <span
            class="grid size-9 shrink-0 place-items-center rounded-xl bg-slate-50 text-dimmed"
            aria-hidden="true"
          >
            <UIcon
              name="i-lucide-bookmark"
              class="size-4.25"
            />
          </span>
          <span class="min-w-0 flex-1">
            <span class="flex items-center gap-2">
              <span
                class="truncate text-sm font-semibold text-highlighted"
                lang="pl"
              >{{ item.frontText }}</span>
              <span class="hidden shrink-0 rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-toned sm:inline">{{ t.grammar.pos[item.pos] }}</span>
            </span>
            <span
              class="mt-0.5 block truncate text-sm text-muted"
              :lang="item.translationLanguage"
            >{{ item.translation }}</span>
          </span>
          <span class="hidden shrink-0 text-xs text-muted sm:block">{{ formatAgo(item.createdAt, now, timeZone) }}</span>
          <UIcon
            name="i-lucide-chevron-right"
            class="size-4.25 shrink-0 text-dimmed"
          />
        </NuxtLink>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import type { VocabularyListResponse } from '#shared/contracts/vocabulary';

// The newest active items and the total of the vocabulary page's default list.
// Loaded in the browser on every visit, like the review counts.
const RECENT_ITEMS = 3;

const t = useUiStrings();
const { me } = useCurrentUser();
const { list } = useVocabularyApi();

const saved = ref<VocabularyListResponse | null>(null);
const failed = ref(false);
const now = ref(new Date());
const timeZone = computed(() => me.value?.settings.effectiveTimezone);

async function load() {
  failed.value = false;
  const result = await list({ sort: 'added', limit: RECENT_ITEMS });
  now.value = new Date();
  if (result.ok) {
    saved.value = result.data;
  }
  // On 401 the API composable already goes to the login page.
  else if (result.failure.status !== 401) {
    failed.value = true;
  }
}

onMounted(() => void load());
</script>
