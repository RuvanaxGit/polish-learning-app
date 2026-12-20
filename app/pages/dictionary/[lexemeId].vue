<template>
  <section class="space-y-6">
    <UButton
      :to="backLink"
      icon="i-lucide-arrow-left"
      color="neutral"
      variant="link"
      class="-ml-2"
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
      <USkeleton class="h-8 w-1/2" />
      <p
        class="text-sm text-muted"
        role="status"
      >
        {{ t.details.loading }}
      </p>
      <USkeleton class="h-32 w-full" />
      <USkeleton class="h-48 w-full" />
    </div>

    <div
      v-else-if="state.kind === 'not_found'"
      class="space-y-2"
      data-testid="details-not-found"
    >
      <h1 class="text-2xl font-semibold">
        {{ t.details.notFound }}
      </h1>
      <p class="text-muted">
        {{ t.details.notFoundHelp }}
      </p>
    </div>

    <template v-else-if="state.kind === 'error'">
      <h1 class="text-2xl font-semibold">
        {{ t.details.title }}
      </h1>
      <DictionaryLlmLimitAlert
        :failure="state.failure"
        bucket="details"
        :retry="() => load(lexemeId)"
      />
    </template>

    <template v-else>
      <header class="space-y-2">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0">
            <h1
              class="break-words text-3xl font-semibold"
              lang="pl"
              data-testid="details-lemma"
            >
              {{ state.response.lexeme.lemma }}
            </h1>
            <p class="text-muted">
              {{ lexemeLabel(t, state.response.lexeme) }}
            </p>
          </div>
          <DictionaryAiLabel />
        </div>
        <p
          class="text-sm text-muted"
          data-testid="details-language"
        >
          {{ t.details.language(t.languages[state.response.language]) }}
        </p>
      </header>

      <UAlert
        v-if="state.response.status === 'no_details'"
        color="neutral"
        variant="subtle"
        icon="i-lucide-info"
        :description="t.details.noDetails"
        data-testid="details-unavailable"
      />

      <template v-else>
        <UCard>
          <template #header>
            <h2 class="font-medium">
              {{ t.details.meanings }}
            </h2>
          </template>
          <DictionaryMeaningsList
            :meanings="state.response.details.meanings"
            :language="state.response.language"
          />
        </UCard>

        <UCard
          v-if="state.response.details.aspectPartner || state.response.details.notes"
          :ui="{ body: 'space-y-3' }"
        >
          <dl class="space-y-3 text-sm">
            <div v-if="state.response.details.aspectPartner">
              <dt class="text-muted">
                {{ t.details.aspectPartner }}
              </dt>
              <dd>
                <NuxtLink
                  :to="{ path: '/search', query: { q: state.response.details.aspectPartner } }"
                  class="font-medium text-primary underline underline-offset-2"
                  lang="pl"
                  data-testid="details-aspect-partner"
                >{{ state.response.details.aspectPartner }}</NuxtLink>
              </dd>
            </div>
            <div v-if="state.response.details.notes">
              <dt class="text-muted">
                {{ t.details.notes }}
              </dt>
              <dd
                class="break-words"
                :lang="state.response.language"
              >
                {{ state.response.details.notes }}
              </dd>
            </div>
          </dl>
        </UCard>

        <UCard class="min-w-0">
          <template #header>
            <h2 class="font-medium">
              {{ t.details.forms }}
            </h2>
          </template>
          <DictionaryParadigmView
            :paradigm="state.response.details.paradigm"
            :lexeme="state.response.lexeme"
          />
        </UCard>
      </template>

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
