<template>
  <section class="space-y-4">
    <div class="space-y-1">
      <h1 class="text-2xl font-semibold">
        {{ t.dashboard.title }}
      </h1>
      <p
        v-if="me"
        class="text-muted"
        data-testid="greeting"
      >
        {{ t.dashboard.greeting(me.user.name) }}
      </p>
    </div>

    <form
      role="search"
      class="flex flex-col gap-2 sm:flex-row sm:items-start"
      novalidate
      data-testid="dashboard-search-form"
      @submit.prevent="onSearch"
    >
      <UFormField
        :label="t.search.label"
        name="q"
        :error="searchError ?? undefined"
        class="min-w-0 flex-1"
      >
        <UInput
          v-model="searchDraft"
          type="search"
          size="lg"
          icon="i-lucide-search"
          lang="pl"
          :placeholder="t.search.placeholder"
          autocomplete="off"
          autocapitalize="off"
          :spellcheck="false"
          enterkeyhint="search"
          class="w-full"
          data-testid="dashboard-search-input"
        />
      </UFormField>
      <UButton
        type="submit"
        size="lg"
        icon="i-lucide-search"
        class="justify-center sm:mt-6"
        :disabled="!hydrated"
        data-testid="dashboard-search-submit"
      >
        {{ t.search.submit }}
      </UButton>
    </form>

    <UCard
      :ui="{ body: 'space-y-4' }"
      data-testid="dashboard-review"
    >
      <template #header>
        <h2 class="font-medium">
          {{ t.dashboard.review.heading }}
        </h2>
      </template>

      <div
        v-if="status === 'loading'"
        class="grid gap-3 sm:grid-cols-3"
        :aria-label="t.dashboard.review.loading"
        aria-busy="true"
        data-testid="dashboard-loading"
      >
        <USkeleton
          v-for="index in 3"
          :key="index"
          class="h-20 w-full"
        />
      </div>

      <UAlert
        v-else-if="status === 'error'"
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        :description="t.dashboard.review.loadFailed"
        :actions="[{ label: t.dashboard.review.tryAgain, color: 'neutral', variant: 'outline', onClick: load }]"
        data-testid="dashboard-error"
      />

      <UAlert
        v-else-if="status === 'timezone'"
        color="warning"
        variant="subtle"
        icon="i-lucide-globe"
        :title="t.review.timezone.title"
        :description="t.review.timezone.description"
        :actions="[{ label: t.review.timezone.action, color: 'neutral', variant: 'outline', to: '/settings' }]"
        data-testid="dashboard-timezone"
      />

      <template v-else-if="counts">
        <dl
          class="grid gap-3 sm:grid-cols-3"
          data-testid="dashboard-counts"
        >
          <div
            v-for="tile in tiles"
            :key="tile.key"
            class="rounded-md border border-default p-3"
          >
            <dt class="text-sm font-medium">
              {{ tile.label }}
            </dt>
            <dd
              class="text-2xl font-semibold tabular-nums"
              :data-testid="`dashboard-count-${tile.key}`"
            >
              {{ tile.value }}
            </dd>
            <dd class="text-xs text-muted">
              {{ tile.hint }}
            </dd>
          </div>
        </dl>

        <p
          v-if="counts.due === 0 && counts.learning === 0"
          class="text-sm text-muted"
          data-testid="dashboard-nothing-due"
        >
          {{ t.dashboard.review.nothingDue }}
          <ULink
            to="/search"
            class="text-primary"
          >
            {{ t.dashboard.review.goToSearch }}
          </ULink>
        </p>
        <UAlert
          v-if="counts.newRemaining === 0"
          color="neutral"
          variant="subtle"
          icon="i-lucide-info"
          :description="t.dashboard.review.limitReached"
          :actions="[{ label: t.dashboard.review.goToSettings, color: 'neutral', variant: 'outline', to: '/settings' }]"
          data-testid="dashboard-limit-reached"
        />

        <UButton
          to="/review"
          icon="i-lucide-layers"
          class="w-full justify-center sm:w-auto"
          data-testid="dashboard-start-review"
        >
          {{ t.dashboard.review.start }}
        </UButton>
      </template>
    </UCard>
  </section>
</template>

<script setup lang="ts">
import { LOOKUP_QUERY_MAX_CODE_POINTS } from '#shared/contracts/dictionary-api';
import type { ReviewQueueResponse } from '#shared/contracts/review';
import { prepareSearchQuery } from '#shared/dictionary/search-query';

// Dashboard: the default authenticated landing page (D-18); it links to review
// and never redirects there. The counts come from the review queue with
// `limit=0`, so they match the review page (D-62). "New cards left today" is
// the remaining daily allowance, not the number of New cards the user has.
// The search field only opens the search page (`/search?q=`), which does the
// lookup. Statistics are Phase 5.

type Status = 'loading' | 'error' | 'timezone' | 'ready';

const t = useUiStrings();
const { me } = useCurrentUser();
const api = useReviewApi();
const hydrated = useHydrated();

useHead({ title: `${t.dashboard.title} · ${t.app.name}` });

const searchDraft = ref('');
const searchError = ref<string | null>(null);

function onSearch() {
  const prepared = prepareSearchQuery(searchDraft.value);
  if (!prepared.ok) {
    searchError.value = prepared.reason === 'empty' ? t.search.invalid.empty : t.search.invalid.tooLong(LOOKUP_QUERY_MAX_CODE_POINTS);
    return;
  }
  searchError.value = null;
  void navigateTo({ path: '/search', query: { q: prepared.query } });
}

const status = ref<Status>('loading');
const counts = ref<ReviewQueueResponse['counts'] | null>(null);

const tiles = computed(() => (counts.value
  ? [
      { key: 'due', label: t.dashboard.review.due, hint: t.dashboard.review.dueHint, value: counts.value.due },
      { key: 'learning', label: t.dashboard.review.learning, hint: t.dashboard.review.learningHint, value: counts.value.learning },
      { key: 'new', label: t.dashboard.review.newRemaining, hint: t.dashboard.review.newRemainingHint, value: counts.value.newRemaining },
    ]
  : []));

async function load() {
  status.value = 'loading';
  const result = await api.queue(0);
  if (result.ok) {
    counts.value = result.data.counts;
    status.value = 'ready';
  }
  else if (conflictCode(result.failure) === 'timezone_unsupported') {
    status.value = 'timezone';
  }
  else if (result.failure.status !== 401) {
    status.value = 'error';
  }
}

// Loaded in the browser, like the review page, so the counts are fresh on every visit.
onMounted(load);
</script>
