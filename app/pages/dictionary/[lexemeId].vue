<template>
  <section class="mx-auto max-w-[856px] space-y-5">
    <UButton
      :to="backLink"
      icon="i-lucide-arrow-left"
      color="neutral"
      variant="link"
      class="-ml-2.5"
      data-testid="details-back"
    >
      {{ t.details.backToSearch }}
    </UButton>

    <div
      v-if="state.kind === 'loading'"
      class="space-y-4"
      aria-busy="true"
      data-testid="details-loading"
    >
      <h1 class="sr-only">
        {{ t.details.title }}
      </h1>
      <USkeleton class="h-52 rounded-[22px]" />
      <p
        class="text-sm text-muted"
        role="status"
      >
        {{ t.details.loading }}
      </p>
      <USkeleton class="h-72 rounded-[22px]" />
    </div>

    <div
      v-else-if="state.kind === 'not_found'"
      class="space-y-2"
      data-testid="details-not-found"
    >
      <h1 class="page-title">
        {{ t.details.notFound }}
      </h1>
      <p class="text-muted">
        {{ t.details.notFoundHelp }}
      </p>
    </div>

    <template v-else-if="state.kind === 'error'">
      <h1 class="page-title">
        {{ t.details.title }}
      </h1>
      <DictionaryLlmLimitAlert
        :failure="state.failure"
        bucket="details"
        :retry="() => load(lexemeId)"
      />
    </template>

    <template v-else>
      <UCard
        as="header"
        :ui="{ body: 'p-6 sm:p-8' }"
      >
        <div class="flex items-start justify-between gap-4">
          <DictionaryLexemeTags :lexeme="state.response.lexeme" />
          <DictionaryAiLabel class="shrink-0" />
        </div>
        <h1
          class="mt-3 break-words text-4xl/tight font-semibold tracking-[-0.045em] text-highlighted sm:text-5xl/tight"
          lang="pl"
          data-testid="details-lemma"
        >
          {{ state.response.lexeme.lemma }}
        </h1>
        <template v-if="state.response.status === 'ok'">
          <!-- The main meanings in short; the full list is right below. -->
          <p
            class="mt-3 line-clamp-2 break-words text-xl text-toned"
            :lang="state.response.language"
            data-testid="details-translation"
          >
            {{ state.response.details.meanings.map(meaning => meaning.translation).join('; ') }}
          </p>
          <p
            v-if="state.response.details.aspectPartner"
            class="mt-3 text-sm text-muted"
          >
            {{ t.details.aspectPartner }}:
            <NuxtLink
              :to="{ path: '/search', query: { q: state.response.details.aspectPartner } }"
              class="rounded-sm font-medium text-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-primary"
              lang="pl"
              data-testid="details-aspect-partner"
            >{{ state.response.details.aspectPartner }}</NuxtLink>
          </p>
        </template>
        <p
          class="mt-3 text-xs text-muted"
          data-testid="details-language"
        >
          {{ t.details.language(t.languages[state.response.language]) }}
        </p>
      </UCard>

      <UAlert
        v-if="state.response.status === 'no_details'"
        color="neutral"
        variant="subtle"
        icon="i-lucide-info"
        :description="t.details.noDetails"
        data-testid="details-unavailable"
      />

      <UCard
        v-else
        :ui="{ body: 'px-6 py-0 sm:px-8 sm:py-0' }"
      >
        <DictionaryDetailsSection
          :title="t.details.meanings"
          :badge="String(state.response.details.meanings.length)"
          open
        >
          <DictionaryMeaningsList
            :meanings="state.response.details.meanings"
            :language="state.response.language"
          />
        </DictionaryDetailsSection>
        <DictionaryParadigmView
          :paradigm="state.response.details.paradigm"
          :lexeme="state.response.lexeme"
        />
        <DictionaryDetailsSection
          v-if="state.response.details.notes"
          :title="t.details.notes"
          data-testid="details-notes"
        >
          <p
            class="break-words text-sm leading-6 text-toned"
            :lang="state.response.language"
          >
            {{ state.response.details.notes }}
          </p>
        </DictionaryDetailsSection>
      </UCard>

      <div class="flex justify-end">
        <DictionaryReportProblem :targets="reportTargets" />
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { detailsRequestSchema } from '#shared/contracts/dictionary-api';
import type { DetailsResponse } from '#shared/contracts/dictionary-api';
import type { ApiFailure } from '~/utils/fetch-error';
import type { ReportTarget } from '~/utils/report-target';

// Details (US-05). Loaded in the browser only (a POST that may make a paid LLM
// call needs an Origin header for the CSRF check), once per lexeme id, never
// retried automatically. The language is the user's current one, chosen by the
// server from settings.

type State
  = | Readonly<{ kind: 'loading' }>
    | Readonly<{ kind: 'not_found' }>
    | Readonly<{ kind: 'error'; failure: ApiFailure }>
    | Readonly<{ kind: 'ready'; response: DetailsResponse }>;

const t = useUiStrings();
const route = useRoute();
const { details } = useDictionaryApi();
const lastSearch = useState<string>('last-search-query', () => '');

const lexemeId = computed(() => (typeof route.params.lexemeId === 'string' ? route.params.lexemeId : ''));
const state = ref<State>({ kind: 'loading' });
const backLink = computed(() => (lastSearch.value === '' ? '/search' : { path: '/search', query: { q: lastSearch.value } }));

useHead({ title: computed(() => `${state.value.kind === 'ready' ? state.value.response.lexeme.lemma : t.details.title} · ${t.app.name}`) });

let latestRequest = 0;

async function load(id: string) {
  const request = ++latestRequest;
  if (!detailsRequestSchema.safeParse({ lexemeId: id }).success) {
    state.value = { kind: 'not_found' };
    return;
  }
  state.value = { kind: 'loading' };
  const result = await details(id);
  if (request !== latestRequest) {
    return;
  }
  if (result.ok) {
    state.value = { kind: 'ready', response: result.data };
  }
  else if (result.failure.status === 404 || result.failure.status === 400) {
    state.value = { kind: 'not_found' };
  }
  else {
    state.value = { kind: 'error', failure: result.failure };
  }
}

watch(lexemeId, id => void load(id));
onMounted(() => void load(lexemeId.value));

const reportTargets = computed((): ReportTarget[] => {
  if (state.value.kind !== 'ready') {
    return [];
  }
  const { lexeme, detailsId } = state.value.response;
  return [
    { key: 'details', type: 'details', id: detailsId, label: t.report.targets.details },
    { key: 'lexeme', type: 'lexeme', id: lexeme.id, label: t.report.targets.lexeme, quote: { text: lexeme.lemma, lang: 'pl' } },
  ];
});
</script>
