<template>
  <section class="mx-auto max-w-[876px]">
    <h1 class="mb-5 text-2xl font-semibold tracking-[-0.03em] text-highlighted">
      {{ t.search.title }}
    </h1>

    <SearchBox
      ref="searchBox"
      v-model="draft"
      v-model:problem="problem"
      :label="t.search.label"
      label-hidden
      test-id="search"
      :loading="state.kind === 'loading'"
      @search="onSearch"
    />

    <div
      :aria-label="t.search.resultsRegion"
      aria-live="polite"
      :aria-busy="state.kind === 'loading'"
      role="region"
      class="mt-8 space-y-4"
      data-testid="search-results"
    >
      <p
        v-if="state.kind === 'idle'"
        class="text-muted"
        data-testid="search-idle"
      >
        {{ t.search.idle }}
      </p>

      <div
        v-else-if="state.kind === 'loading'"
        class="space-y-3"
        data-testid="search-loading"
      >
        <span class="sr-only">{{ t.search.loading }}</span>
        <USkeleton class="h-5 w-1/3" />
        <USkeleton class="h-96 rounded-[22px]" />
      </div>

      <DictionaryLlmLimitAlert
        v-else-if="state.kind === 'error'"
        :failure="state.failure"
        bucket="lookup"
        :retry="() => run(state.kind === 'error' ? state.query : '')"
      />

      <template v-else-if="state.kind === 'result'">
        <UAlert
          v-if="state.response.suggestion"
          color="info"
          variant="subtle"
          icon="i-lucide-lightbulb"
          data-testid="search-suggestion"
        >
          <template #description>
            {{ t.search.didYouMean }}
            <NuxtLink
              :to="{ path: '/search', query: { q: state.response.suggestion } }"
              class="font-semibold text-primary underline underline-offset-2"
              lang="pl"
              data-testid="search-suggestion-link"
            >{{ state.response.suggestion }}</NuxtLink>?
          </template>
        </UAlert>

        <div
          v-if="state.response.status === 'no_result'"
          class="space-y-1 rounded-2xl border border-dashed border-default px-5 py-8 text-center"
          data-testid="search-no-result"
        >
          <p class="font-semibold text-highlighted">
            {{ t.search.noResultsFor }}
            <span lang="pl">“{{ state.response.query.normalized }}”</span>
          </p>
          <p class="text-sm text-muted">
            {{ state.response.isPolish ? t.search.noResultHelp : t.search.notPolish }}
          </p>
        </div>

        <template v-else>
          <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <p
              class="min-w-0 break-words text-sm text-muted"
              data-testid="search-results-for"
            >
              {{ t.search.analysisFor }}
              <strong
                class="font-semibold text-default"
                lang="pl"
              >“{{ state.response.query.normalized }}”</strong>
            </p>
            <!-- Not with a suggestion: "zolw" is a misspelling, not an inflected form. -->
            <p
              v-if="!state.response.suggestion"
              class="text-xs text-muted"
              data-testid="search-form-found"
            >
              {{ state.response.analyses.some(analysis => analysis.isLemma) ? t.search.lemmaFound : t.search.formFound }}
            </p>
          </div>

          <UAlert
            v-if="state.response.translationsUnavailable"
            color="warning"
            variant="subtle"
            icon="i-lucide-languages"
            :description="translationsUnavailableMessage(state.response.translationsUnavailable)"
            data-testid="translations-unavailable"
          />

          <DictionaryLexemeResult
            v-for="group in groupAnalyses(state.response.analyses)"
            :key="`${state.query}:${group.lexeme.id}`"
            :group="group"
            :source-query="state.response.query.normalized"
          />
        </template>
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { LookupResponse, TranslationsUnavailable } from '#shared/contracts/dictionary-api';
import { prepareSearchQuery } from '#shared/dictionary/search-query';
import type { ApiFailure } from '~/utils/fetch-error';

// Search (US-03, US-04). The URL (?q=) is the single source of truth: submitting
// pushes a new query, and the page searches whenever the query changes (also
// for back/forward and "did you mean" links). Requests run in the browser
// only: the POST needs an Origin header for the CSRF check, which an SSR
// request does not have. Nothing is retried automatically.

type State
  = | Readonly<{ kind: 'idle' }>
    | Readonly<{ kind: 'loading'; query: string }>
    | Readonly<{ kind: 'result'; query: string; response: LookupResponse }>
    | Readonly<{ kind: 'error'; query: string; failure: ApiFailure }>;

const t = useUiStrings();
const route = useRoute();
const router = useRouter();
const { me } = useCurrentUser();
const { lookup } = useDictionaryApi();
// Lets the details page link back to these results.
const lastSearch = useState<string>('last-search-query', () => '');

useHead({ title: `${t.search.title} · ${t.app.name}` });

const routeQuery = computed(() => (typeof route.query.q === 'string' ? route.query.q : ''));
const draft = ref(routeQuery.value);
const problem = ref<'empty' | 'too_long' | null>(null);
// Server render shows the loading state for a URL with a query, so hydration doesn't flash "idle".
const state = ref<State>(routeQuery.value === '' ? { kind: 'idle' } : { kind: 'loading', query: routeQuery.value });

// Responses to superseded requests (fast typing, back navigation) are ignored.
let latestRequest = 0;

async function run(raw: string) {
  const prepared = prepareSearchQuery(raw);
  if (!prepared.ok) {
    problem.value = prepared.reason;
    state.value = { kind: 'idle' };
    return;
  }
  problem.value = null;
  const request = ++latestRequest;
  state.value = { kind: 'loading', query: prepared.query };
  const result = await lookup(prepared.query);
  if (request !== latestRequest) {
    return;
  }
  if (result.ok) {
    state.value = { kind: 'result', query: prepared.query, response: result.data };
    lastSearch.value = prepared.query;
  }
  else if (result.failure.status === 400) {
    problem.value = 'too_long';
    state.value = { kind: 'idle' };
  }
  else {
    state.value = { kind: 'error', query: prepared.query, failure: result.failure };
  }
}

/** A checked and prepared query from the search box. */
function onSearch(query: string) {
  draft.value = query;
  // The same search is already running: don't send it twice (the button is
  // disabled too, but Enter or a programmatic submit can still reach here).
  if (state.value.kind === 'loading' && state.value.query === query) {
    return;
  }
  if (query === routeQuery.value) {
    // Same URL: the watcher won't fire, so an explicit re-submit searches again.
    void run(query);
  }
  else {
    void router.push({ path: '/search', query: { q: query } });
  }
}

const searchBox = useTemplateRef('searchBox');
useQuickSearch().onFocusRequested(() => {
  searchBox.value?.select();
});

watch(routeQuery, (query) => {
  draft.value = query;
  if (query === '') {
    latestRequest++;
    problem.value = null;
    state.value = { kind: 'idle' };
    return;
  }
  void run(query);
});

onMounted(() => {
  if (routeQuery.value !== '') {
    void run(routeQuery.value);
  }
});

function translationsUnavailableMessage(unavailable: TranslationsUnavailable): string {
  switch (unavailable.code) {
    case 'quota_exceeded':
      return t.search.translationsUnavailable.quota_exceeded(
        unavailable.resetsAt ? formatResetTime(unavailable.resetsAt, me.value?.settings.effectiveTimezone) : t.limits.midnightUtc,
      );
    case 'llm_unavailable':
      return t.search.translationsUnavailable.llm_unavailable;
    case 'llm_failed':
      return t.search.translationsUnavailable.llm_failed;
  }
}
</script>
