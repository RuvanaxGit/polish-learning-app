<template>
  <UCard
    as="article"
    :aria-labelledby="headingId"
    :ui="{ body: 'space-y-4', header: 'space-y-1' }"
    data-testid="search-result"
  >
    <template #header>
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="min-w-0">
          <h2
            :id="headingId"
            class="break-words text-xl font-semibold"
            lang="pl"
            data-testid="result-lemma"
          >
            {{ group.lexeme.lemma }}
          </h2>
          <p
            class="text-sm text-muted"
            data-testid="result-pos"
          >
            {{ lexemeLabel(t, group.lexeme) }}
          </p>
        </div>
        <DictionaryAiLabel />
      </div>
    </template>

    <div>
      <p class="text-xs font-medium uppercase tracking-wide text-muted">
        {{ t.dictionary.translation }}
      </p>
      <p
        v-if="group.translation"
        class="break-words text-lg"
        :lang="group.translation.language"
        data-testid="result-translation"
      >
        {{ group.translation.text }}
      </p>
      <p
        v-else
        class="text-muted italic"
        data-testid="result-no-translation"
      >
        {{ t.dictionary.noTranslation }}
      </p>
    </div>

    <ul class="space-y-2">
      <li
        v-for="reading in group.readings"
        :key="reading.wordFormId"
        class="space-y-1"
        data-testid="result-reading"
      >
        <p class="text-sm">
          <span class="text-muted">{{ reading.isLemma ? t.dictionary.dictionaryForm : t.dictionary.form }}:</span>
          {{ ' ' }}
          <span
            class="font-medium"
            lang="pl"
          >{{ reading.form }}</span>
        </p>
        <DictionaryGrammarTags :tags="reading.tags" />
      </li>
    </ul>

    <VocabularySaveWord
      :group="group"
      :source-query="sourceQuery"
      class="border-t border-default pt-4"
    />

    <template #footer>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <UButton
          :to="`/dictionary/${group.lexeme.id}`"
          icon="i-lucide-book-open"
          trailing-icon="i-lucide-chevron-right"
          :aria-label="t.dictionary.detailsFor(group.lexeme.lemma)"
          data-testid="result-details"
        >
          {{ t.dictionary.details }}
        </UButton>
        <DictionaryReportProblem :targets="reportTargets" />
      </div>
    </template>
  </UCard>
</template>

<script setup lang="ts">
import type { LookupGroup } from '~/utils/lookup-groups';
import type { ReportTarget } from '~/utils/report-target';

const props = defineProps<{ group: LookupGroup; sourceQuery: string }>();
const t = useUiStrings();
const headingId = useId();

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
