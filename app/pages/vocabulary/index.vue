<template>
  <section class="space-y-6">
    <div class="space-y-1">
      <h1 class="text-2xl font-semibold">
        {{ t.vocabulary.list.title }}
      </h1>
      <p
        class="text-muted"
        data-testid="vocabulary-count"
      >
        <template v-if="response">
          {{ t.vocabulary.list.count(response.total) }}
        </template>
        <USkeleton
          v-else
          class="h-5 w-32"
        />
      </p>
    </div>

    <UCard :ui="{ body: 'space-y-3' }">
      <UInput
        v-model="draft"
        type="search"
        icon="i-lucide-search"
        :aria-label="t.vocabulary.list.search"
        :placeholder="t.vocabulary.list.searchPlaceholder"
        autocomplete="off"
        :maxlength="VOCABULARY_SEARCH_MAX_LENGTH"
        class="w-full"
        data-testid="vocabulary-search"
      />
      <div
        role="group"
        :aria-label="t.vocabulary.list.filters"
        class="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2 sm:grid-cols-3"
      >
        <USelect
          v-model="kind"
          :items="kindItems"
          :aria-label="t.vocabulary.list.kind.any"
          data-testid="vocabulary-kind"
        />
        <USelect
          v-model="pos"
          :items="posItems"
          :aria-label="t.vocabulary.list.pos"
          data-testid="vocabulary-pos"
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
        <USelect
          v-model="sort"
          :items="sortItems"
          :aria-label="t.vocabulary.list.sort.added"
          class="min-[400px]:col-span-2 sm:col-span-2"
          data-testid="vocabulary-sort"
        />
      </div>
    </UCard>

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
      class="space-y-2"
      aria-busy="true"
      data-testid="vocabulary-loading"
    >
      <USkeleton
        v-for="index in 3"
        :key="index"
        class="h-14 w-full"
      />
    </div>

    <div
      v-else-if="response.total === 0"
      class="space-y-3 rounded-lg border border-dashed border-default p-6 text-center"
      data-testid="vocabulary-empty"
    >
      <template v-if="hasFilters">
        <p class="font-medium">
          {{ t.vocabulary.list.noMatches }}
        </p>
        <UButton
          color="neutral"
          variant="outline"
          icon="i-lucide-x"
          data-testid="vocabulary-clear-filters"
          @click="clearFilters"
        >
          {{ t.vocabulary.list.clearFilters }}
        </UButton>
      </template>
      <template v-else>
        <p class="font-medium">
          {{ t.vocabulary.list.empty }}
        </p>
        <p class="text-sm text-muted">
          {{ t.vocabulary.list.emptyHelp }}
        </p>
        <UButton
          to="/search"
          icon="i-lucide-search"
        >
          {{ t.vocabulary.list.goToSearch }}
        </UButton>
      </template>
    </div>

    <template v-else>
      <UCard :ui="{ body: 'p-0 sm:p-0' }">
        <UTable
          :data="response.items"
          :columns="columns"
          :loading="loading"
          :aria-busy="loading"
          class="w-full"
          data-testid="vocabulary-table"
        >
          <template #polish-cell="{ row }">
            <div
              class="min-w-0 space-y-0.5"
              data-testid="vocabulary-row"
            >
              <NuxtLink
                :to="`/vocabulary/${row.original.id}`"
                class="break-words font-medium text-default hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                lang="pl"
                data-testid="vocabulary-row-link"
              >{{ row.original.frontText }}</NuxtLink>
              <p
                class="break-words text-default sm:hidden"
                :lang="row.original.translationLanguage"
              >
                {{ row.original.translation }}
              </p>
              <div class="flex flex-wrap items-center gap-1 sm:hidden">
                <VocabularyStateBadge :state="row.original.card.state" />
                <UBadge
                  v-if="row.original.archivedAt"
                  color="neutral"
                  variant="outline"
                >
                  {{ t.vocabulary.archived }}
                </UBadge>
              </div>
              <p class="text-xs text-muted">
                {{ t.vocabulary.list.added(formatDate(row.original.createdAt, timeZone)) }}
              </p>
            </div>
          </template>

          <template #translation-cell="{ row }">
            <div class="flex flex-wrap items-center gap-1">
              <span
                class="break-words text-default"
                :lang="row.original.translationLanguage"
                data-testid="vocabulary-row-translation"
              >{{ row.original.translation }}</span>
              <UBadge
                v-if="row.original.translationLanguage !== currentLanguage"
                color="warning"
                variant="outline"
                size="sm"
                :title="t.vocabulary.language(t.languages[row.original.translationLanguage])"
                data-testid="language-badge"
              >
                {{ row.original.translationLanguage.toUpperCase() }}
              </UBadge>
            </div>
          </template>

          <template #grammar-cell="{ row }">
            <ul class="flex flex-wrap gap-1">
              <li
                v-for="label in grammarLabels(row.original)"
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
          </template>

          <template #state-cell="{ row }">
            <div class="flex flex-wrap items-center gap-1">
              <VocabularyStateBadge :state="row.original.card.state" />
              <UBadge
                v-if="row.original.archivedAt"
                color="neutral"
                variant="outline"
                data-testid="archived-badge"
              >
                {{ t.vocabulary.archived }}
              </UBadge>
            </div>
          </template>

          <template #due-cell="{ row }">
            <span data-testid="vocabulary-row-due">{{ cardDueLabel(t, row.original.card, now, timeZone) }}</span>
          </template>

          <template #actions-cell="{ row }">
            <VocabularyDeleteButton
              :item="row.original"
              compact
              @deleted="onDeleted"
            />
          </template>
        </UTable>
      </UCard>

      <div
        v-if="response.total > PAGE_SIZE"
        class="flex justify-center"
      >
        <UPagination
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
import type { TableColumn } from '@nuxt/ui';
import type { LocationQueryRaw } from 'vue-router';

// My vocabulary (US-07, US-14). The URL holds search, filters, sort, and page,
// so back navigation from an item restores the list. Loaded in the browser,
// like the other pages; every change replaces the URL and reloads the page of
// results. Only the filters the API supports are offered (no FSRS state filter).

const PAGE_SIZE = 20;
const ANY = 'any';
const SEARCH_DELAY_MS = 300;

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

const columns: TableColumn<VocabularyItemResponse>[] = [
  { id: 'polish', header: t.vocabulary.list.columns.polish, meta: { class: { td: 'whitespace-normal min-w-32' } } },
  { id: 'translation', header: t.vocabulary.list.columns.translation, meta: { class: { th: 'hidden sm:table-cell', td: 'hidden sm:table-cell whitespace-normal' } } },
  { id: 'grammar', header: t.vocabulary.list.columns.grammar, meta: { class: { th: 'hidden md:table-cell', td: 'hidden md:table-cell whitespace-normal' } } },
  { id: 'state', header: t.vocabulary.list.columns.state, meta: { class: { th: 'hidden sm:table-cell', td: 'hidden sm:table-cell' } } },
  { id: 'due', header: t.vocabulary.list.columns.due, meta: { class: { td: 'whitespace-normal' } } },
  { id: 'actions', header: () => h('span', { class: 'sr-only' }, t.vocabulary.list.columns.actions), meta: { class: { td: 'w-px' } } },
];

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
