<template>
  <section
    :aria-labelledby="headingId"
    class="space-y-4"
    data-testid="save-word"
  >
    <div class="space-y-1">
      <h3
        :id="headingId"
        class="text-sm font-semibold text-default"
      >
        {{ t.vocabulary.save.heading }}
      </h3>
      <p class="text-xs text-muted">
        {{ formReading ? t.vocabulary.save.help : t.vocabulary.save.helpLemmaOnly }}
      </p>
    </div>

    <URadioGroup
      v-if="formReading"
      v-model="mode"
      :items="modeItems"
      variant="card"
      orientation="horizontal"
      :ui="{
        fieldset: 'grid gap-2 sm:grid-cols-3',
        item: 'min-h-16 items-center bg-default p-3 has-data-[state=checked]:border-primary-400 has-data-[state=checked]:bg-default has-data-[state=checked]:ring-2 has-data-[state=checked]:ring-primary-100',
        label: 'text-xs font-semibold',
        description: 'mt-0.5 break-words text-xs',
      }"
      :aria-labelledby="headingId"
      data-testid="save-mode"
    />

    <UFormField
      :label="t.vocabulary.save.translation"
      :help="translationProblem ? undefined : (group.translation ? t.vocabulary.save.translationHelp : t.vocabulary.save.translationMissing)"
      :error="translationProblem ?? undefined"
    >
      <UInput
        v-model="translation"
        :lang="language"
        autocomplete="off"
        class="w-full"
        data-testid="save-translation"
      />
    </UFormField>

    <UAlert
      v-if="outcome?.kind === 'saved'"
      color="success"
      variant="subtle"
      icon="i-lucide-bookmark-check"
      role="status"
      data-testid="save-outcome"
    >
      <template #description>
        <ul class="space-y-1">
          <li
            v-for="saved in outcome.items"
            :key="saved.item.id"
            class="flex flex-wrap items-center gap-x-2"
            data-testid="save-outcome-item"
          >
            <span>{{ outcomeText(saved) }}</span>
            <NuxtLink
              :to="`/vocabulary/${saved.item.id}`"
              class="font-medium text-primary underline underline-offset-2"
            >{{ t.vocabulary.save.open }}</NuxtLink>
          </li>
        </ul>
      </template>
    </UAlert>
    <UAlert
      v-else-if="outcome?.kind === 'error'"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      :description="outcome.message"
      role="alert"
      data-testid="save-error"
    />

    <div class="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
      <!-- Other actions of the result, beside the save button. -->
      <slot name="actions" />
      <UButton
        icon="i-lucide-bookmark"
        class="justify-center px-5"
        :loading="saving"
        :disabled="!hydrated || saving || translationProblem !== null || translation.trim() === ''"
        data-testid="save-submit"
        @click="onSave"
      >
        {{ t.vocabulary.save.submit[effectiveMode] }}
      </UButton>
    </div>
  </section>
</template>

<script setup lang="ts">
import { VOCABULARY_TRANSLATION_MAX_LENGTH } from '#shared/contracts/vocabulary';
import type { SaveVocabularyResponse } from '#shared/contracts/vocabulary';
import type { LookupGroup } from '~/utils/lookup-groups';

// Save from a search result (US-06). The user picks the lemma, the searched
// form, or both, and may edit the translation first; a missing translation is
// typed by hand (D-54). Saving never calls the LLM. A repeated save returns
// the existing item unchanged, archived or not, and says so.

type SaveMode = 'lemma' | 'form' | 'both';
type Outcome
  = | Readonly<{ kind: 'saved'; items: SaveVocabularyResponse['items'] }>
    | Readonly<{ kind: 'error'; message: string }>;

const props = defineProps<{ group: LookupGroup; sourceQuery: string }>();

const t = useUiStrings();
const hydrated = useHydrated();
const { me } = useCurrentUser();
const { save } = useVocabularyApi();
const headingId = useId();

// The searched spelling is one saved form whatever its readings (AC-5), so any
// reading identifies it. A reading spelled like the lemma is the lemma item.
const formReading = computed(() => (props.group.readings.some(reading => reading.isLemma) ? null : props.group.readings[0] ?? null));
const mode = ref<SaveMode>('lemma');
const effectiveMode = computed((): SaveMode => (formReading.value ? mode.value : 'lemma'));

// The language the user sees: the lookup's, or the current setting when the lookup had none.
const language = computed(() => props.group.translation?.language ?? me.value?.settings.translationLanguage ?? 'ru');
const translation = ref(props.group.translation?.text ?? '');
const translationProblem = computed(() => ([...translation.value.trim()].length > VOCABULARY_TRANSLATION_MAX_LENGTH
  ? t.vocabulary.save.translationTooLong(VOCABULARY_TRANSLATION_MAX_LENGTH)
  : null));

const modeItems = computed(() => {
  const lemma = props.group.lexeme.lemma;
  const form = formReading.value?.form ?? '';
  const { modes } = t.vocabulary.save;
  return [
    { value: 'lemma', label: modes.lemma.label, description: modes.lemma.description(lemma) },
    { value: 'form', label: modes.form.label, description: modes.form.description(form) },
    { value: 'both', label: modes.both.label, description: modes.both.description(lemma, form) },
  ];
});

const saving = ref(false);
const outcome = ref<Outcome | null>(null);

function outcomeText(saved: SaveVocabularyResponse['items'][number]): string {
  if (saved.created) {
    return t.vocabulary.save.created(saved.item.frontText);
  }
  return saved.item.archivedAt === null ? t.vocabulary.save.existing(saved.item.frontText) : t.vocabulary.save.existingArchived(saved.item.frontText);
}

async function onSave() {
  const text = translation.value.trim();
  if (saving.value || text === '' || translationProblem.value) {
    return;
  }
  saving.value = true;
  try {
    const result = await save({
      lexemeId: props.group.lexeme.id,
      wordFormId: effectiveMode.value === 'lemma' ? null : formReading.value?.wordFormId ?? null,
      mode: effectiveMode.value,
      translation: text,
      translationLanguage: language.value,
      sourceQuery: props.sourceQuery,
    });
    if (result.ok) {
      outcome.value = { kind: 'saved', items: result.data.items };
    }
    else if (conflictCode(result.failure) === 'translation_language_changed') {
      outcome.value = { kind: 'error', message: t.vocabulary.save.languageChanged };
    }
    else {
      outcome.value = { kind: 'error', message: result.failure.status === 404 ? t.vocabulary.save.notFound : t.vocabulary.save.failed };
    }
  }
  finally {
    saving.value = false;
  }
}
</script>
