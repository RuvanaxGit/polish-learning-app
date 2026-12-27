<template>
  <section class="mx-auto max-w-[1040px]">
    <p class="mb-2 text-sm font-medium text-primary">
      {{ t.vocabulary.list.eyebrow }}
    </p>
    <h1 class="page-title">
      {{ t.vocabulary.list.title }}
    </h1>
    <p
      class="mt-2 text-sm text-muted"
      data-testid="vocabulary-count"
    >
      <template v-if="response">
        {{ t.vocabulary.list.count(response.total) }}
      </template>
      <!-- A span: a div inside a paragraph is invalid and breaks hydration. -->
      <USkeleton
        v-else
        as="span"
        class="block h-5 w-32"
      />
    </p>

    <!-- Search, part of speech, and sort first, as in the prototype; then the PRD's other filters (US-07). -->
    <div
      role="group"
      :aria-label="t.vocabulary.list.filters"
      class="mb-5 mt-7 grid grid-cols-[3fr_2fr] gap-2 rounded-2xl border border-default/80 bg-default p-3 shadow-[0_1px_3px_rgba(15,23,42,.03)] sm:grid-cols-3 sm:gap-3 sm:p-4"
    >
      <UInput
        v-model="draft"
        type="search"
        icon="i-lucide-search"
        :aria-label="t.vocabulary.list.search"
        :placeholder="t.vocabulary.list.searchPlaceholder"
        autocomplete="off"
        :maxlength="VOCABULARY_SEARCH_MAX_LENGTH"
        class="max-sm:col-span-2"
        :ui="{ base: 'bg-slate-50/60 focus:bg-default' }"
        data-testid="vocabulary-search"
      />
      <USelect
        v-model="pos"
        :items="posItems"
        :aria-label="t.vocabulary.list.pos"
        class="max-sm:col-span-2"
        data-testid="vocabulary-pos"
      />
      <USelect
        v-model="sort"
        :items="sortItems"
        :aria-label="t.vocabulary.list.sort.added"
        class="max-sm:col-span-2"
        data-testid="vocabulary-sort"
      />
      <USelect
        v-model="kind"
        :items="kindItems"
        :aria-label="t.vocabulary.list.kind.any"
        class="max-sm:col-span-2"
        data-testid="vocabulary-kind"
      />
      <USelect
        v-model="language"
        :items="languageItems"
        :aria-label="t.vocabulary.list.language"
        data-testid="vocabulary-language"
      />
      <USelect
        v-model="archived"
        :items="archivedItems"
        :aria-label="t.vocabulary.archived"
        data-testid="vocabulary-archived"
      />
    </div>

    <UAlert
      v-if="failed"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      :title="t.vocabulary.list.loadFailed"
      :actions="[{ label: t.vocabulary.list.tryAgain, color: 'neutral', variant: 'outline', onClick: () => void load() }]"
      role="alert"
      data-testid="vocabulary-error"
    />

    <div
      v-else-if="!response"
      class="space-y-3"
      aria-busy="true"
      data-testid="vocabulary-loading"
    >
      <USkeleton
        v-for="index in 3"
        :key="index"
        class="h-36 rounded-2xl xl:h-18"
      />
    </div>

    <div
      v-else-if="response.total === 0 && hasFilters"
      class="rounded-2xl border border-default/80 bg-default px-5 py-14 text-center"
      data-testid="vocabulary-empty"
    >
      <p class="font-medium text-highlighted">
        {{ t.vocabulary.list.noMatches }}
      </p>
      <p class="mt-1 text-sm text-muted">
        {{ t.vocabulary.list.noMatchesHelp }}
      </p>
      <UButton
        color="neutral"
        variant="outline"
        class="mt-4"
        data-testid="vocabulary-clear-filters"
        @click="clearFilters"
      >
        {{ t.vocabulary.list.clearFilters }}
      </UButton>
    </div>

    <div
      v-else-if="response.total === 0"
      class="rounded-[22px] border border-default/80 bg-default px-6 py-16 text-center shadow-[0_4px_20px_rgba(15,23,42,.04)] sm:py-20"
      data-testid="vocabulary-empty"
    >
      <span
        class="mx-auto grid size-12 place-items-center rounded-2xl bg-primary-50 text-primary"
        aria-hidden="true"
      >
        <UIcon
          name="i-lucide-bookmark"
          class="size-5.5"
        />
      </span>
      <p class="mt-5 text-lg font-semibold text-highlighted">
        {{ t.vocabulary.list.empty }}
      </p>
      <p class="mx-auto mt-2 max-w-sm text-sm leading-6 text-muted">
        {{ t.vocabulary.list.emptyHelp }}
      </p>
      <UButton
        to="/search"
        icon="i-lucide-search"
        class="mt-6 px-5"
      >
        {{ t.vocabulary.list.goToSearch }}
      </UButton>
    </div>

    <template v-else>
      <!-- One list for both layouts: cards, and table-like rows from `xl`. The
           header is only visual; each value carries its own label. -->
      <div
        class="transition-opacity xl:overflow-hidden xl:rounded-2xl xl:border xl:border-default/80 xl:bg-default"
        :class="loading ? 'opacity-60' : ''"
        :aria-busy="loading"
        data-testid="vocabulary-table"
      >
        <div
          class="hidden border-b border-slate-100 bg-slate-50/60 px-5 py-3 text-[11px] font-semibold uppercase tracking-[.08em] text-muted xl:grid"
          :class="ROW_COLUMNS"
          aria-hidden="true"
          data-testid="vocabulary-table-header"
        >
          <span>{{ t.vocabulary.list.columns.polish }}</span>
          <span>{{ t.vocabulary.list.columns.translation }}</span>
          <span>{{ t.vocabulary.list.columns.grammar }}</span>
          <span>{{ t.vocabulary.list.columns.state }}</span>
          <span>{{ t.vocabulary.list.columns.due }}</span>
        </div>
        <ul class="space-y-3 xl:space-y-0 xl:divide-y xl:divide-slate-100">
          <li
            v-for="item in response.items"
            :key="item.id"
            class="relative grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 rounded-2xl border border-default/80 bg-default p-4 shadow-[0_1px_2px_rgba(15,23,42,.03)] transition-colors hover:bg-slate-50 xl:rounded-none xl:border-x-0 xl:border-b-0 xl:px-5 xl:shadow-none xl:first:border-t-0"
            :class="ROW_COLUMNS"
            data-testid="vocabulary-row"
          >
            <div class="col-start-1 row-start-1 min-w-0 xl:col-auto xl:row-auto">
              <!-- The link covers the whole row; only the delete button is above it. -->
              <NuxtLink
                :to="`/vocabulary/${item.id}`"
                class="break-words text-base font-semibold text-highlighted outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-primary xl:text-sm xl:after:rounded-none"
                lang="pl"
                data-testid="vocabulary-row-link"
              >{{ item.frontText }}</NuxtLink>
              <p class="mt-0.5 hidden text-xs text-muted xl:block">
                {{ t.vocabulary.list.added(formatDate(item.createdAt, timeZone)) }}
              </p>
            </div>

            <div class="col-start-1 row-start-2 mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-toned xl:col-auto xl:row-auto xl:mt-0">
              <span
                class="line-clamp-2 min-w-0 break-words"
                :lang="item.translationLanguage"
                data-testid="vocabulary-row-translation"
              >{{ item.translation }}</span>
              <UBadge
                v-if="item.translationLanguage !== currentLanguage"
                color="warning"
                variant="soft"
                size="sm"
                data-testid="language-badge"
              >
                <span aria-hidden="true">{{ item.translationLanguage.toUpperCase() }}</span>
                <span class="sr-only">{{ t.vocabulary.language(t.languages[item.translationLanguage]) }}</span>
              </UBadge>
            </div>

            <ul class="col-span-2 mt-4 flex min-w-0 flex-wrap gap-1.5 xl:col-span-1 xl:mt-0 xl:gap-1">
              <li
                v-for="label in grammarLabels(item)"
                :key="label"
              >
                <UBadge
                  color="neutral"
                  variant="soft"
                  size="sm"
                >
                  {{ label }}
                </UBadge>
              </li>
            </ul>

            <div class="col-start-2 row-span-2 row-start-1 flex flex-col items-end gap-1 xl:col-auto xl:row-auto xl:items-start">
              <span class="sr-only">{{ t.vocabulary.list.columns.state }}:</span>
              <VocabularyStateBadge :state="item.card.state" />
              <VocabularyArchivedBadge v-if="item.archivedAt" />
            </div>

            <p class="col-span-2 mt-4 flex items-center gap-2 border-t border-slate-100 pr-12 pt-3 text-xs text-muted xl:col-span-1 xl:mt-0 xl:border-0 xl:p-0">
              <UIcon
                name="i-lucide-clock"
                class="size-3.5 shrink-0 xl:hidden"
              />
              <span>
                <span class="xl:sr-only">{{ t.vocabulary.list.columns.due }}:</span>
                {{ ' ' }}
                <span
                  class="font-medium text-toned xl:font-normal"
                  data-testid="vocabulary-row-due"
                >{{ cardDueLabel(t, item.card, now, timeZone) }}</span>
              </span>
            </p>

            <div class="absolute bottom-0 right-1.5 z-10 xl:static">
              <VocabularyDeleteButton
                :item="item"
                compact
                @deleted="onDeleted"
              />
            </div>
          </li>
        </ul>
      </div>

      <div
        v-if="response.total > PAGE_SIZE"
        class="mt-6 flex justify-center"
      >
        <UPagination
          size="sm"
          :page="filters.page"
          :total="response.total"
          :items-per-page="PAGE_SIZE"
          :aria-label="t.vocabulary.list.pagination"
          data-testid="vocabulary-pagination"
          @update:page="page => setQuery({ page: page > 1 ? String(page) : undefined }, false)"
        />
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { partsOfSpeech } from '#shared/contracts/dictionary';
import { translationLanguages } from '#shared/contracts/settings';
import { listVocabularyQuerySchema, VOCABULARY_SEARCH_MAX_LENGTH } from '#shared/contracts/vocabulary';
import type { ListVocabularyQuery, VocabularyItemResponse, VocabularyListResponse } from '#shared/contracts/vocabulary';
import type { LocationQueryRaw } from 'vue-router';

// My vocabulary (US-07, US-14). The URL holds search, filters, sort, and page,
// so back navigation from an item restores the list. Loaded in the browser,
// like the other pages; every change replaces the URL and reloads the page of
// results. Only the filters the API supports are offered (no FSRS state filter).

const PAGE_SIZE = 20;
const ANY = 'any';
const SEARCH_DELAY_MS = 300;
// The columns of the header and the rows from `xl`: Polish, translation, grammar, status, next review, delete.
const ROW_COLUMNS = 'xl:grid-cols-[minmax(170px,1.2fr)_minmax(150px,1fr)_150px_125px_110px_44px] xl:items-center xl:gap-4';

const t = useUiStrings();
const route = useRoute();
const router = useRouter();
const { me } = useCurrentUser();
const { list } = useVocabularyApi();
// Lets an item page link back to this exact list.
const lastList = useState<string>('last-vocabulary-list', () => '/vocabulary');

useHead({ title: `${t.vocabulary.list.title} · ${t.app.name}` });

const shape = listVocabularyQuerySchema.shape;
const single = (value: unknown) => (typeof value === 'string' ? value : undefined);
const filters = computed(() => {
  const query = route.query;
  const page = Number.parseInt(single(query.page) ?? '1', 10);
  return {
    search: single(query.q) ?? '',
    kind: shape.kind.safeParse(single(query.kind)).data,
    pos: shape.pos.safeParse(single(query.pos)).data,
    language: shape.language.safeParse(single(query.language)).data,
    archived: shape.archived.safeParse(single(query.archived)).data ?? 'active',
    sort: shape.sort.safeParse(single(query.sort)).data ?? 'added',
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
});
const hasFilters = computed(() => {
  const value = filters.value;
  return value.search.trim() !== '' || value.kind !== undefined || value.pos !== undefined || value.language !== undefined || value.archived !== 'active';
});

const timeZone = computed(() => me.value?.settings.effectiveTimezone);
const currentLanguage = computed(() => me.value?.settings.translationLanguage);
const now = ref(new Date());

/** Changes the URL; any filter change goes back to page 1. */
function setQuery(changes: LocationQueryRaw, resetPage = true) {
  const merged: LocationQueryRaw = { ...route.query, ...changes, ...(resetPage ? { page: undefined } : {}) };
  const query = Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== undefined));
  void router.replace({ path: '/vocabulary', query });
}

function clearFilters() {
  draft.value = '';
  void router.replace({ path: '/vocabulary', query: filters.value.sort === 'added' ? {} : { sort: filters.value.sort } });
}

/** A select bound to one query parameter; `ANY` (or the default) removes it. */
function queryModel<T extends string>(key: string, read: () => T | undefined, fallback: string = ANY) {
  return computed({
    get: () => read() ?? fallback,
    set: (value: string) => setQuery({ [key]: value === fallback ? undefined : value }),
  });
}

const kind = queryModel('kind', () => filters.value.kind);
const pos = queryModel('pos', () => filters.value.pos);
const language = queryModel('language', () => filters.value.language);
const archived = queryModel('archived', () => filters.value.archived, 'active');
const sort = queryModel('sort', () => filters.value.sort, 'added');

type SelectItem = { value: string; label: string };
const kindItems: SelectItem[] = [
  { value: ANY, label: t.vocabulary.list.kind.any },
  { value: 'lemma', label: t.vocabulary.list.kind.lemma },
  { value: 'form', label: t.vocabulary.list.kind.form },
];
const posItems = [{ value: ANY, label: t.vocabulary.list.anyPos }, ...partsOfSpeech.map(value => ({ value, label: t.grammar.pos[value] }))];
const languageItems = [{ value: ANY, label: t.vocabulary.list.anyLanguage }, ...translationLanguages.map(value => ({ value, label: t.languages[value] }))];
const archivedItems = (['active', 'archived', 'all'] as const).map((value): SelectItem => ({ value, label: t.vocabulary.list.archived[value] }));
const sortItems = (['added', 'due', 'alphabetical'] as const).map((value): SelectItem => ({ value, label: t.vocabulary.list.sort[value] }));

// The search box updates the URL after a short pause in typing.
const draft = ref(filters.value.search);
let searchTimer: ReturnType<typeof setTimeout> | undefined;
watch(draft, (value) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (value.trim() !== filters.value.search.trim()) {
      setQuery({ q: value.trim() === '' ? undefined : value });
    }
  }, SEARCH_DELAY_MS);
});
watch(() => filters.value.search, (value) => {
  if (value.trim() !== draft.value.trim()) {
    draft.value = value;
  }
});
onBeforeUnmount(() => clearTimeout(searchTimer));

function grammarLabels(item: VocabularyItemResponse): string[] {
  const labels: string[] = [t.grammar.pos[item.pos]];
  const discriminator = t.grammar.discriminator[item.discriminator];
  if (discriminator !== '') {
    labels.push(discriminator);
  }
  if (item.kind === 'form') {
    labels.push(t.vocabulary.kind.form);
  }
  return labels;
}

const response = ref<VocabularyListResponse | null>(null);
const loading = ref(false);
const failed = ref(false);
let latestRequest = 0;

async function load() {
  const request = ++latestRequest;
  const value = filters.value;
  const query: ListVocabularyQuery = {
    archived: value.archived,
    sort: value.sort,
    limit: PAGE_SIZE,
    offset: (value.page - 1) * PAGE_SIZE,
    ...(value.search.trim() === '' ? {} : { search: value.search }),
    ...(value.kind ? { kind: value.kind } : {}),
    ...(value.pos ? { pos: value.pos } : {}),
    ...(value.language ? { language: value.language } : {}),
  };
  loading.value = true;
  const result = await list(query);
  if (request !== latestRequest) {
    return;
  }
  loading.value = false;
  now.value = new Date();
  if (result.ok) {
    failed.value = false;
    response.value = result.data;
    // A page past the end (after deletions): show the last page instead.
    if (result.data.items.length === 0 && result.data.total > 0 && value.page > 1) {
      setQuery({ page: String(Math.ceil(result.data.total / PAGE_SIZE)) }, false);
    }
  }
  else {
    failed.value = true;
  }
}

function onDeleted() {
  void load();
}

// The route also changes once while leaving this page: ignore other paths.
const onListPage = () => route.path === '/vocabulary';
watch(filters, () => {
  if (onListPage()) {
    void load();
  }
});
watch(() => route.fullPath, (path) => {
  if (onListPage()) {
    lastList.value = path;
  }
}, { immediate: true });
onMounted(() => void load());
</script>
