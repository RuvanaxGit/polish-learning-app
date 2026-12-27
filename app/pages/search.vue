<template>
  <section class="space-y-6">
    <div class="space-y-1">
      <h1 class="text-2xl font-semibold">
        {{ t.search.title }}
      </h1>
      <p class="text-muted">
        {{ t.search.subtitle }}
      </p>
    </div>

    <form
      role="search"
      class="flex flex-col gap-2 sm:flex-row sm:items-start"
      novalidate
      data-testid="search-form"
      @submit.prevent="onSubmit"
    >
      <UFormField
        :label="t.search.label"
        name="q"
        :error="invalidMessage ?? undefined"
        class="min-w-0 flex-1"
      >
        <UInput
          v-model="draft"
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
          data-testid="search-input"
        />
      </UFormField>
      <UButton
        type="submit"
        size="lg"
        icon="i-lucide-search"
        class="justify-center sm:mt-6"
        :loading="state.kind === 'loading' && hydrated"
        :disabled="!hydrated || state.kind === 'loading'"
        data-testid="search-submit"
      >
        {{ t.search.submit }}
      </UButton>
    </form>

    <div
      :aria-label="t.search.resultsRegion"
      aria-live="polite"
      :aria-busy="state.kind === 'loading'"
      role="region"
      class="space-y-4"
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
        <USkeleton class="h-6 w-1/3" />
        <USkeleton class="h-40 w-full" />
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
          class="space-y-1"
          data-testid="search-no-result"
        >
          <p class="font-medium">
            {{ t.search.noResultsFor }}
            <span lang="pl">“{{ state.response.query.normalized }}”</span>
          </p>
          <p class="text-sm text-muted">
            {{ state.response.isPolish ? t.search.noResultHelp : t.search.notPolish }}
          </p>
        </div>

        <template v-else>
          <p
            class="text-sm text-muted"
            data-testid="search-results-for"
          >
            {{ t.search.resultsFor }}
            <span
              class="font-medium text-default"
              lang="pl"
            >“{{ state.response.query.normalized }}”</span>
          </p>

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
import { LOOKUP_QUERY_MAX_CODE_POINTS } from '#shared/contracts/dictionary-api';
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
const hydrated = useHydrated();
const { me } = useCurrentUser();
const { lookup } = useDictionaryApi();
// Lets the details page link back to these results.
const lastSearch = useState<string>('last-search-query', () => '');

useHead({ title: `${t.search.title} · ${t.app.name}` });

const routeQuery = computed(() => (typeof route.query.q === 'string' ? route.query.q : ''));
const draft = ref(routeQuery.value);
const invalidMessage = ref<string | null>(null);
// Server render shows the loading state for a URL with a query, so hydration doesn't flash "idle".
const state = ref<State>(routeQuery.value === '' ? { kind: 'idle' } : { kind: 'loading', query: routeQuery.value });

// Responses to superseded requests (fast typing, back navigation) are ignored.
let latestRequest = 0;

async function run(raw: string) {
  const prepared = prepareSearchQuery(raw);
  if (!prepared.ok) {
    showInvalid(prepared.reason);
    state.value = { kind: 'idle' };
    return;
  }
  invalidMessage.value = null;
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
    showInvalid('too_long');
    state.value = { kind: 'idle' };
  }
  else {
    state.value = { kind: 'error', query: prepared.query, failure: result.failure };
  }
}

function showInvalid(reason: 'empty' | 'too_long') {
  invalidMessage.value = reason === 'empty' ? t.search.invalid.empty : t.search.invalid.tooLong(LOOKUP_QUERY_MAX_CODE_POINTS);
}

function onSubmit() {
  const prepared = prepareSearchQuery(draft.value);
  if (!prepared.ok) {
    showInvalid(prepared.reason);
    return;
  }
  draft.value = prepared.query;
  // The same search is already running: don't send it twice (the button is
  // disabled too, but Enter or a programmatic submit can still reach here).
  if (state.value.kind === 'loading' && state.value.query === prepared.query) {
    return;
  }
  if (prepared.query === routeQuery.value) {
    // Same URL: the watcher won't fire, so an explicit re-submit searches again.
    void run(prepared.query);
  }
  else {
    void router.push({ path: '/search', query: { q: prepared.query } });
  }
}

watch(routeQuery, (query) => {
  draft.value = query;
  if (query === '') {
    latestRequest++;
    invalidMessage.value = null;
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
