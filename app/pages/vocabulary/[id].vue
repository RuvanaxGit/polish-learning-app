<template>
  <section class="space-y-6">
    <UButton
      :to="lastList"
      icon="i-lucide-arrow-left"
      color="neutral"
      variant="link"
      class="-ml-2"
      data-testid="item-back"
    >
      {{ t.vocabulary.detail.back }}
    </UButton>

    <div
      v-if="state.kind === 'loading'"
      class="space-y-4"
      aria-busy="true"
      data-testid="item-loading"
    >
      <h1 class="sr-only">
        {{ t.vocabulary.detail.loading }}
      </h1>
      <USkeleton class="h-8 w-1/2" />
      <USkeleton class="h-40 w-full" />
      <USkeleton class="h-32 w-full" />
    </div>

    <div
      v-else-if="state.kind === 'not_found'"
      class="space-y-2"
      data-testid="item-not-found"
    >
      <h1 class="text-2xl font-semibold">
        {{ t.vocabulary.detail.notFound }}
      </h1>
      <p class="text-muted">
        {{ t.vocabulary.detail.notFoundHelp }}
      </p>
    </div>

    <UAlert
      v-else-if="state.kind === 'error'"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      :title="t.vocabulary.detail.loadFailed"
      :actions="[{ label: t.vocabulary.list.tryAgain, color: 'neutral', variant: 'outline', onClick: () => void load() }]"
      role="alert"
      data-testid="item-error"
    />

    <template v-else-if="state.kind === 'ready' && item">
      <header class="space-y-2">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0 space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <h1
                class="break-words text-3xl font-semibold"
                lang="pl"
                data-testid="item-front"
              >
                {{ item.frontText }}
              </h1>
              <UBadge
                color="primary"
                variant="soft"
                data-testid="item-kind"
              >
                {{ t.vocabulary.kind[item.kind] }}
              </UBadge>
              <UBadge
                v-if="item.archivedAt"
                color="neutral"
                variant="outline"
                data-testid="archived-badge"
              >
                {{ t.vocabulary.archived }}
              </UBadge>
            </div>
            <p class="text-muted">
              {{ lexemeLabel(t, item) }}
            </p>
          </div>
          <div class="flex flex-wrap gap-2">
            <UButton
              :icon="item.archivedAt ? 'i-lucide-archive-restore' : 'i-lucide-archive'"
              color="neutral"
              variant="outline"
              :loading="archiving"
              :disabled="!hydrated || archiving"
              data-testid="item-archive"
              @click="onArchive"
            >
              {{ item.archivedAt ? t.vocabulary.detail.restore : t.vocabulary.detail.archive }}
            </UButton>
            <VocabularyDeleteButton
              :item="item"
              @deleted="onDeleted"
            />
          </div>
        </div>
      </header>

      <UAlert
        v-if="notice"
        color="warning"
        variant="subtle"
        icon="i-lucide-refresh-cw"
        :description="notice"
        role="alert"
        :close="true"
        data-testid="item-notice"
        @update:open="notice = null"
      />
      <UAlert
        v-if="item.archivedAt"
        color="neutral"
        variant="subtle"
        icon="i-lucide-archive"
        :description="t.vocabulary.detail.archivedNotice"
        data-testid="item-archived-notice"
      />

      <UCard :ui="{ body: 'space-y-4' }">
        <template #header>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="font-medium">
              {{ t.vocabulary.detail.translation }}
            </h2>
            <div class="flex flex-wrap items-center gap-2 text-sm text-muted">
              <UBadge
                :color="item.translationLanguage === currentLanguage ? 'neutral' : 'warning'"
                variant="outline"
                data-testid="language-badge"
              >
                {{ t.languages[item.translationLanguage] }}
              </UBadge>
              <span data-testid="item-translation-source">{{ t.vocabulary.detail.source[item.translationSource] }}</span>
            </div>
          </div>
        </template>

        <div
          v-if="currentLanguage && item.translationLanguage !== currentLanguage"
          class="flex flex-col gap-3 rounded-lg bg-elevated p-3 sm:flex-row sm:items-center sm:justify-between"
          data-testid="convert-offer"
        >
          <p class="text-sm">
            {{ t.vocabulary.convert.offer(t.languages[item.translationLanguage], t.languages[currentLanguage]) }}
          </p>
          <VocabularyConvertTranslation
            :item-id="item.id"
            :language="currentLanguage"
            @converted="onConverted"
            @stale="onStale"
          />
        </div>

        <form
          class="space-y-4"
          novalidate
          data-testid="item-edit"
          @submit.prevent="onSaveEdit"
        >
          <UFormField
            :label="t.vocabulary.detail.edit"
            :error="translationTooLong ? t.vocabulary.save.translationTooLong(VOCABULARY_TRANSLATION_MAX_LENGTH) : undefined"
          >
            <UInput
              v-model="translationDraft"
              :lang="item.translationLanguage"
              autocomplete="off"
              class="w-full"
              data-testid="item-translation"
            />
          </UFormField>
          <UFormField
            :label="t.vocabulary.detail.note"
            :hint="`${noteLength} / ${VOCABULARY_NOTE_MAX_LENGTH}`"
            :error="noteLength > VOCABULARY_NOTE_MAX_LENGTH ? t.vocabulary.detail.noteTooLong(VOCABULARY_NOTE_MAX_LENGTH) : undefined"
          >
            <UTextarea
              v-model="noteDraft"
              :placeholder="t.vocabulary.detail.notePlaceholder"
              :rows="2"
              autoresize
              class="w-full"
              data-testid="item-note"
            />
          </UFormField>
          <div class="flex justify-end">
            <UButton
              type="submit"
              icon="i-lucide-save"
              class="w-full justify-center sm:w-auto"
              :loading="savingEdit"
              :disabled="!hydrated || savingEdit || !editValid || Object.keys(editChanges).length === 0"
              data-testid="item-save"
            >
              {{ t.vocabulary.detail.saveChanges }}
            </UButton>
          </div>
        </form>
      </UCard>

      <div class="grid gap-6 md:grid-cols-2">
        <UCard :ui="{ body: 'space-y-3' }">
          <template #header>
            <h2 class="font-medium">
              {{ t.vocabulary.detail.grammar }}
            </h2>
          </template>
          <p class="text-sm">
            <span class="text-muted">{{ item.kind === 'form' ? t.vocabulary.detail.formOf : t.vocabulary.detail.dictionaryEntry }}:</span>
            {{ ' ' }}
            <NuxtLink
              :to="`/dictionary/${item.lexemeId}`"
              class="font-medium text-primary underline underline-offset-2"
              lang="pl"
              data-testid="item-lemma"
            >{{ item.lemma }}</NuxtLink>
          </p>
          <div
            v-if="item.formTags"
            class="space-y-2"
          >
            <p class="text-sm text-muted">
              {{ t.vocabulary.detail.readings }}
            </p>
            <DictionaryGrammarTags
              v-for="(tags, index) in item.formTags"
              :key="index"
              :tags="tags"
            />
          </div>
        </UCard>

        <UCard>
          <template #header>
            <h2 class="font-medium">
              {{ t.vocabulary.detail.card }}
            </h2>
          </template>
          <dl
            class="grid grid-cols-2 gap-x-4 gap-y-3 text-sm"
            data-testid="item-card"
          >
            <div>
              <dt class="text-muted">
                {{ t.vocabulary.detail.cardState }}
              </dt>
              <dd>
                <VocabularyStateBadge :state="item.card.state" />
              </dd>
            </div>
            <div>
              <dt class="text-muted">
                {{ t.vocabulary.detail.nextReview }}
              </dt>
              <dd
                :title="item.card.state === 'new' ? undefined : formatDateTime(item.card.dueAt, timeZone)"
                data-testid="item-due"
              >
                {{ cardDueLabel(t, item.card, now, timeZone) }}
              </dd>
            </div>
            <div>
              <dt class="text-muted">
                {{ t.vocabulary.detail.reps }}
              </dt>
              <dd class="tabular-nums">
                {{ item.card.reps }}
              </dd>
            </div>
            <div>
              <dt class="text-muted">
                {{ t.vocabulary.detail.lapses }}
              </dt>
              <dd class="tabular-nums">
                {{ item.card.lapses }}
              </dd>
            </div>
            <div class="col-span-2">
              <dt class="text-muted">
                {{ t.vocabulary.detail.lastReview }}
              </dt>
              <dd>
                {{ item.card.lastReviewAt ? formatDateTime(item.card.lastReviewAt, timeZone) : t.vocabulary.detail.never }}
              </dd>
            </div>
          </dl>
        </UCard>
      </div>

      <UCard :ui="{ body: state.response.reviews.length > 0 ? 'p-0 sm:p-0' : undefined }">
        <template #header>
          <h2 class="font-medium">
            {{ t.vocabulary.detail.history }}
          </h2>
        </template>
        <p
          v-if="state.response.reviews.length === 0"
          class="text-sm text-muted"
          data-testid="item-no-history"
        >
          {{ t.vocabulary.detail.noHistory }}
        </p>
        <UTable
          v-else
          :data="state.response.reviews"
          :columns="historyColumns"
          data-testid="item-history"
        >
          <template #date-cell="{ row }">
            {{ formatDateTime(row.original.reviewedAt, timeZone) }}
          </template>
          <template #rating-cell="{ row }">
            {{ t.review.ratings[row.original.rating] }}
          </template>
          <template #state-cell="{ row }">
            {{ t.vocabulary.state[row.original.stateBefore] }} → {{ t.vocabulary.state[row.original.stateAfter] }}
          </template>
          <template #next-cell="{ row }">
            {{ formatDateTime(row.original.dueAfter, timeZone) }}
          </template>
        </UTable>
      </UCard>
    </template>
  </section>
</template>

<script setup lang="ts">
import { VOCABULARY_NOTE_MAX_LENGTH, VOCABULARY_TRANSLATION_MAX_LENGTH, vocabularyItemParamsSchema } from '#shared/contracts/vocabulary';
import type { UpdateVocabularyItemRequest, VocabularyItemDetailResponse, VocabularyItemResponse } from '#shared/contracts/vocabulary';
import type { TableColumn } from '@nuxt/ui';

// A saved item (US-07, US-11, US-14): its text, translation, grammar, card,
// and review history. Edits send the item version; when someone else changed
// the item first (another tab), the page shows a message and the fresh item.
// Archiving suspends the card and restoring resumes it; deleting asks first.

type State
  = | Readonly<{ kind: 'loading' }>
    | Readonly<{ kind: 'not_found' }>
    | Readonly<{ kind: 'error' }>
    | Readonly<{ kind: 'ready'; response: VocabularyItemDetailResponse }>;

const t = useUiStrings();
const route = useRoute();
const toast = useToast();
const hydrated = useHydrated();
const { me } = useCurrentUser();
const { get, update } = useVocabularyApi();
const lastList = useState<string>('last-vocabulary-list', () => '/vocabulary');

const itemId = computed(() => (typeof route.params.id === 'string' ? route.params.id : ''));
const state = ref<State>({ kind: 'loading' });
const notice = ref<string | null>(null);
const now = ref(new Date());
const timeZone = computed(() => me.value?.settings.effectiveTimezone);
const currentLanguage = computed(() => me.value?.settings.translationLanguage);

const item = computed(() => (state.value.kind === 'ready' ? state.value.response.item : null));

useHead({ title: computed(() => `${state.value.kind === 'ready' ? state.value.response.item.frontText : t.vocabulary.list.title} · ${t.app.name}`) });

const historyColumns: TableColumn<VocabularyItemDetailResponse['reviews'][number]>[] = [
  { id: 'date', header: t.vocabulary.detail.historyColumns.date },
  { id: 'rating', header: t.vocabulary.detail.historyColumns.rating },
  { id: 'state', header: t.vocabulary.detail.historyColumns.state, meta: { class: { th: 'hidden sm:table-cell', td: 'hidden sm:table-cell' } } },
  { id: 'next', header: t.vocabulary.detail.historyColumns.next, meta: { class: { th: 'hidden md:table-cell', td: 'hidden md:table-cell' } } },
];

// ---------------------------------------------------------------------------
// Loading

let latestRequest = 0;

async function load() {
  const request = ++latestRequest;
  if (!vocabularyItemParamsSchema.safeParse({ id: itemId.value }).success) {
    state.value = { kind: 'not_found' };
    return;
  }
  const result = await get(itemId.value);
  if (request !== latestRequest) {
    return;
  }
  now.value = new Date();
  if (result.ok) {
    state.value = { kind: 'ready', response: result.data };
    resetDrafts(result.data.item);
  }
  else {
    state.value = { kind: result.failure.status === 404 ? 'not_found' : 'error' };
  }
}

function setItem(updated: VocabularyItemResponse) {
  if (state.value.kind === 'ready') {
    state.value = { kind: 'ready', response: { ...state.value.response, item: updated } };
    resetDrafts(updated);
  }
}

/** A conflict: say so and show the item as it is now. */
async function showFresh(message: string) {
  notice.value = message;
  await load();
}

watch(itemId, () => {
  notice.value = null;
  state.value = { kind: 'loading' };
  void load();
});
onMounted(() => void load());

// ---------------------------------------------------------------------------
// Editing the translation and note

const translationDraft = ref('');
const noteDraft = ref('');
const savingEdit = ref(false);

function resetDrafts(current: VocabularyItemResponse) {
  translationDraft.value = current.translation;
  noteDraft.value = current.note ?? '';
}

const noteLength = computed(() => [...noteDraft.value.trim()].length);
const translationTooLong = computed(() => [...translationDraft.value.trim()].length > VOCABULARY_TRANSLATION_MAX_LENGTH);
const editValid = computed(() => translationDraft.value.trim() !== '' && !translationTooLong.value && noteLength.value <= VOCABULARY_NOTE_MAX_LENGTH);

/** Only the fields that differ from the loaded item; an empty note clears it. */
const editChanges = computed((): { translation?: string; note?: string | null } => {
  if (state.value.kind !== 'ready') {
    return {};
  }
  const current = state.value.response.item;
  const translation = translationDraft.value.trim();
  const note = noteDraft.value.trim() === '' ? null : noteDraft.value.trim();
  return {
    ...(translation === current.translation ? {} : { translation }),
    ...(note === current.note ? {} : { note }),
  };
});

async function onSaveEdit() {
  if (state.value.kind !== 'ready' || savingEdit.value || !editValid.value || Object.keys(editChanges.value).length === 0) {
    return;
  }
  const request: UpdateVocabularyItemRequest = { expectedVersion: state.value.response.item.version, ...editChanges.value };
  savingEdit.value = true;
  try {
    await applyUpdate(request, t.vocabulary.detail.saved);
  }
  finally {
    savingEdit.value = false;
  }
}

// ---------------------------------------------------------------------------
// Archive, restore, delete, convert

const archiving = ref(false);

async function onArchive() {
  if (state.value.kind !== 'ready' || archiving.value) {
    return;
  }
  const archive = state.value.response.item.archivedAt === null;
  archiving.value = true;
  try {
    await applyUpdate({ archived: archive }, archive ? t.vocabulary.detail.archivedToast : t.vocabulary.detail.restoredToast);
  }
  finally {
    archiving.value = false;
  }
}

async function applyUpdate(request: UpdateVocabularyItemRequest, doneMessage: string) {
  const result = await update(itemId.value, request);
  if (result.ok) {
    notice.value = null;
    setItem(result.data);
    toast.add({ title: doneMessage, color: 'success', icon: 'i-lucide-check' });
  }
  else if (result.failure.status === 404) {
    state.value = { kind: 'not_found' };
  }
  else if (conflictCode(result.failure) !== null) {
    await showFresh(t.vocabulary.detail.changed);
  }
  else {
    toast.add({ title: t.vocabulary.detail.failed, color: 'error', icon: 'i-lucide-circle-alert' });
  }
}

function onConverted(updated: VocabularyItemResponse) {
  notice.value = null;
  setItem(updated);
}

function onStale(message: string) {
  void showFresh(message);
}

function onDeleted() {
  void navigateTo(lastList.value);
}
</script>
