<template>
  <UModal
    v-model:open="open"
    :title="t.vocabulary.convert.title"
    :description="t.vocabulary.convert.description"
  >
    <UButton
      icon="i-lucide-languages"
      color="neutral"
      variant="outline"
      class="justify-center"
      :disabled="!hydrated"
      data-testid="convert-open"
    >
      {{ t.vocabulary.convert.open(t.languages[language]) }}
    </UButton>

    <template #body>
      <div
        v-if="state.kind === 'loading'"
        class="space-y-2"
        aria-busy="true"
      >
        <p
          class="text-sm text-muted"
          role="status"
        >
          {{ t.vocabulary.convert.loading }}
        </p>
        <USkeleton class="h-16 w-full" />
      </div>

      <DictionaryLlmLimitAlert
        v-else-if="state.kind === 'llm_error'"
        :failure="state.failure"
        bucket="lookup"
        :retry="() => void loadPreview()"
      />

      <div
        v-else-if="state.kind === 'ready'"
        class="space-y-4"
        data-testid="convert-preview"
      >
        <dl class="grid gap-3 sm:grid-cols-2">
          <div class="rounded-xl bg-slate-50 p-4">
            <dt class="text-xs font-medium uppercase tracking-wide text-muted">
              {{ t.vocabulary.convert.current }} · {{ t.languages[state.preview.current.language] }}
            </dt>
            <dd
              class="mt-1.5 break-words font-medium text-default"
              :lang="state.preview.current.language"
              data-testid="convert-current"
            >
              {{ state.preview.current.text }}
            </dd>
          </div>
          <div class="rounded-xl bg-primary-50 p-4 ring ring-inset ring-primary-100">
            <dt class="text-xs font-medium uppercase tracking-wide text-muted">
              {{ t.vocabulary.convert.proposed }} · {{ t.languages[state.preview.proposal.language] }}
            </dt>
            <dd
              class="mt-1.5 break-words font-medium text-default"
              :lang="state.preview.proposal.language"
              data-testid="convert-proposal"
            >
              {{ state.preview.proposal.text }}
            </dd>
          </div>
        </dl>
        <DictionaryAiLabel />

        <template v-if="state.preview.requiresOverwriteConfirmation">
          <UAlert
            color="warning"
            variant="subtle"
            icon="i-lucide-triangle-alert"
            :description="t.vocabulary.convert.overwriteWarning"
            data-testid="convert-overwrite-warning"
          />
          <UCheckbox
            v-model="overwrite"
            :label="t.vocabulary.convert.overwriteConfirm"
            data-testid="convert-overwrite"
          />
        </template>

        <UAlert
          v-if="failed"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          :description="t.vocabulary.detail.failed"
          role="alert"
        />
      </div>
    </template>

    <template #footer="{ close }">
      <div class="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <UButton
          color="neutral"
          variant="outline"
          class="justify-center"
          @click="close"
        >
          {{ t.vocabulary.convert.cancel }}
        </UButton>
        <UButton
          icon="i-lucide-check"
          class="justify-center"
          :loading="confirming"
          :disabled="state.kind !== 'ready' || confirming || (state.preview.requiresOverwriteConfirmation && !overwrite)"
          data-testid="convert-confirm"
          @click="onConfirm"
        >
          {{ t.vocabulary.convert.confirm }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { TranslationLanguage } from '#shared/contracts/settings';
import type { TranslationPreviewResponse, VocabularyItemResponse } from '#shared/contracts/vocabulary';

// Translation conversion (US-07, D-56). Opening the dialog asks for a preview,
// which may cost one lookup on a dictionary miss; it is never retried
// automatically. Confirming sends the previewed proposal and item version back,
// never calls the LLM, and leaves the review card as it is. A conflict closes
// the dialog and lets the page reload the item.

type State
  = | Readonly<{ kind: 'loading' }>
    | Readonly<{ kind: 'llm_error'; failure: ApiFailure }>
    | Readonly<{ kind: 'ready'; preview: TranslationPreviewResponse }>;

const props = defineProps<{ itemId: string; language: TranslationLanguage }>();
const emit = defineEmits<{ converted: [item: VocabularyItemResponse]; stale: [message: string] }>();

const t = useUiStrings();
const toast = useToast();
const hydrated = useHydrated();
const { previewTranslation, confirmTranslation } = useVocabularyApi();

const open = ref(false);
const state = ref<State>({ kind: 'loading' });
const overwrite = ref(false);
const confirming = ref(false);
const failed = ref(false);
let latestRequest = 0;

function staleMessage(failure: ApiFailure): string | null {
  const code = conflictCode(failure);
  if (code === null) {
    return failure.status === 404 ? t.vocabulary.detail.notFound : null;
  }
  return code === 'already_in_language' ? t.vocabulary.convert.alreadyInLanguage : t.vocabulary.convert.changed;
}

async function loadPreview() {
  const request = ++latestRequest;
  state.value = { kind: 'loading' };
  const result = await previewTranslation(props.itemId);
  if (request !== latestRequest || !open.value) {
    return;
  }
  if (result.ok) {
    state.value = { kind: 'ready', preview: result.data };
    return;
  }
  const stale = staleMessage(result.failure);
  if (stale) {
    open.value = false;
    emit('stale', stale);
  }
  else {
    state.value = { kind: 'llm_error', failure: result.failure };
  }
}

watch(open, (isOpen) => {
  if (isOpen) {
    overwrite.value = false;
    failed.value = false;
    void loadPreview();
  }
  else {
    latestRequest++;
  }
});

async function onConfirm() {
  if (state.value.kind !== 'ready' || confirming.value) {
    return;
  }
  const { preview } = state.value;
  confirming.value = true;
  failed.value = false;
  try {
    const result = await confirmTranslation(props.itemId, {
      expectedVersion: preview.itemVersion,
      confirmOverwriteEdited: overwrite.value,
      proposal: preview.proposal,
    });
    if (result.ok) {
      open.value = false;
      toast.add({ title: t.vocabulary.convert.done, color: 'success', icon: 'i-lucide-check' });
      emit('converted', result.data);
      return;
    }
    const stale = staleMessage(result.failure);
    if (stale) {
      open.value = false;
      emit('stale', stale);
    }
    else {
      failed.value = true;
    }
  }
  finally {
    confirming.value = false;
  }
}
</script>
