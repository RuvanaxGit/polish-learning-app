<template>
  <UCard
    as="article"
    :aria-labelledby="headingId"
    :ui="{ root: 'ring-primary-200/80 shadow-[0_8px_30px_rgba(15,23,42,.055)]', body: 'divide-y divide-default/70 p-0 sm:p-0' }"
    data-testid="search-result"
  >
    <div class="p-5 sm:p-7">
      <div class="flex items-start justify-between gap-4">
        <p class="flex flex-wrap items-center gap-2 text-xs font-medium text-muted">
          {{ t.dictionary.dictionaryForm }}
          <UBadge
            variant="subtle"
            size="sm"
            class="px-2.5"
          >
            {{ t.vocabulary.kind.lemma }}
          </UBadge>
        </p>
        <DictionaryAiLabel class="shrink-0" />
      </div>
      <h2
        :id="headingId"
        class="mt-2 break-words text-[30px]/tight font-semibold tracking-[-0.04em] text-highlighted sm:text-4xl/tight"
        lang="pl"
        data-testid="result-lemma"
      >
        {{ group.lexeme.lemma }}
      </h2>
      <p
        v-if="group.translation"
        class="mt-2 break-words text-lg text-toned"
        :lang="group.translation.language"
        data-testid="result-translation"
      >
        {{ group.translation.text }}
      </p>
      <p
        v-else
        class="mt-2 text-muted italic"
        data-testid="result-no-translation"
      >
        {{ t.dictionary.noTranslation }}
      </p>
      <DictionaryLexemeTags
        :lexeme="group.lexeme"
        class="mt-5"
        data-testid="result-pos"
      />
    </div>

    <div class="grid divide-y divide-default/70 sm:grid-cols-2 sm:divide-x sm:divide-y-0">
      <div class="min-w-0 p-5 sm:p-7">
        <h3 class="text-[11px] font-semibold uppercase tracking-[.12em] text-muted">
          {{ t.dictionary.searched }}
        </h3>
        <p
          class="mt-2 break-words text-xl font-semibold text-highlighted"
          lang="pl"
          data-testid="result-searched"
        >
          {{ forms.join(', ') }}
        </p>
        <p
          v-if="isLemma"
          class="mt-1 text-sm text-muted"
        >
          {{ t.dictionary.dictionaryForm }}
        </p>
      </div>
      <div class="min-w-0 p-5 sm:p-7">
        <h3 class="text-[11px] font-semibold uppercase tracking-[.12em] text-muted">
          {{ t.dictionary.grammar }}
        </h3>
        <!-- Every reading of the searched spelling (US-04). -->
        <ul class="mt-2 space-y-1.5 text-sm font-medium text-default">
          <li
            v-for="reading in group.readings"
            :key="reading.wordFormId"
            data-testid="result-reading"
          >
            <template v-if="forms.length > 1">
              <span lang="pl">{{ reading.form }}</span>:
            </template>
            {{ readingLabel(reading) }}
          </li>
        </ul>
        <p
          v-if="!isLemma"
          class="mt-1.5 text-sm text-muted"
        >
          {{ t.dictionary.fromLemma }}
          <span
            class="font-medium text-primary"
            lang="pl"
          >{{ group.lexeme.lemma }}</span>
        </p>
      </div>
    </div>

    <VocabularySaveWord
      :group="group"
      :source-query="sourceQuery"
      class="bg-slate-50/60 p-5 sm:p-7"
    >
      <template #actions>
        <DictionaryReportProblem
          :targets="reportTargets"
          class="sm:mr-auto"
        />
        <UButton
          :to="`/dictionary/${group.lexeme.id}`"
          color="neutral"
          variant="outline"
          class="justify-center px-5"
          :aria-label="t.dictionary.detailsFor(group.lexeme.lemma)"
          data-testid="result-details"
        >
          {{ t.dictionary.details }}
        </UButton>
      </template>
    </VocabularySaveWord>
  </UCard>
</template>

<script setup lang="ts">
import type { LookupGroup, LookupReading } from '~/utils/lookup-groups';
import type { ReportTarget } from '~/utils/report-target';

const props = defineProps<{ group: LookupGroup; sourceQuery: string }>();
const t = useUiStrings();
const headingId = useId();

const forms = computed(() => [...new Set(props.group.readings.map(reading => reading.form))]);
const isLemma = computed(() => props.group.readings.some(reading => reading.isLemma));

/** Words without inflection (an adverb, a phrase) have no tags: their part of speech is shown. */
function readingLabel(reading: LookupReading): string {
  const labels = tagLabels(t, reading.tags);
  return labels.length > 0 ? labels.join(', ') : lexemeLabel(t, props.group.lexeme);
}

const reportTargets = computed((): ReportTarget[] => {
  const { lexeme, translation, readings } = props.group;
  const targets: ReportTarget[] = readings.map(reading => ({
    key: `word_form:${reading.wordFormId}`,
    type: 'word_form',
    id: reading.wordFormId,
    label: t.report.targets.wordForm(tagLabels(t, reading.tags).join(', ')),
    quote: { text: reading.form, lang: 'pl' },
  }));
  if (translation) {
    targets.push({
      key: 'translation',
      type: 'translation',
      id: `${lexeme.id}:${translation.language}`,
      label: t.report.targets.translation,
      quote: { text: translation.text, lang: translation.language },
    });
  }
  targets.push({ key: 'lexeme', type: 'lexeme', id: lexeme.id, label: t.report.targets.lexeme, quote: { text: lexeme.lemma, lang: 'pl' } });
  return targets;
});
</script>
