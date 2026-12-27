<template>
  <DictionaryDetailsSection
    v-if="hasContent"
    :title="t.details.forms"
    data-testid="details-forms"
  >
    <div
      class="space-y-5"
      data-testid="paradigm"
      :data-kind="paradigm.kind"
    >
      <p
        v-if="reflexive"
        class="text-sm text-muted"
      >
        {{ t.dictionary.reflexiveNote }}
      </p>

      <dl
        v-if="lines.length > 0"
        class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm"
      >
        <template
          v-for="line in lines"
          :key="line.key"
        >
          <dt class="text-muted">
            {{ line.label }}
          </dt>
          <dd lang="pl">
            {{ line.forms.map(form => withSie(form)).join(' / ') }}
          </dd>
        </template>
      </dl>

      <DictionaryParadigmTable
        v-for="table in tables"
        :key="table.key"
        :title="table.title"
        :title-hidden="table.title === t.details.forms"
        :row-header="table.rowHeader"
        :columns="table.columns"
        :rows="table.rows"
        :reflexive="reflexive"
      />

      <div
        v-if="paradigm.kind === 'list'"
        class="relative max-w-full overflow-x-auto rounded-xl border border-default"
        role="region"
        :aria-label="t.details.forms"
        tabindex="0"
        data-testid="paradigm-table"
      >
        <table class="min-w-full text-sm">
          <thead class="bg-elevated">
            <tr>
              <th
                scope="col"
                class="px-3 py-2 text-left font-medium text-muted"
              >
                {{ t.details.paradigm.form }}
              </th>
              <th
                scope="col"
                class="px-3 py-2 text-left font-medium text-muted"
              >
                {{ t.details.paradigm.grammar }}
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-default">
            <tr
              v-for="(entry, index) in paradigm.forms"
              :key="index"
            >
              <td
                class="px-3 py-2 whitespace-nowrap"
                lang="pl"
              >
                {{ entry.form }}
              </td>
              <td class="px-3 py-2">
                {{ tagLabels(t, entry.tags).join(', ') }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </DictionaryDetailsSection>
</template>

<script setup lang="ts">
import type { LexemeSummary } from '#shared/contracts/dictionary-api';
import type { Paradigm } from '#shared/contracts/paradigm';
import { adjectiveLines, adjectiveTables, nounTables, verbTables } from '~/utils/paradigm-tables';
import type { ParadigmLine, ParadigmTableData } from '~/utils/paradigm-tables';

// The "Grammatical forms" section of a details v2 entry (D-40), rendered from
// its fixed slots. A word without forms has no section.
const props = defineProps<{ paradigm: Paradigm; lexeme: LexemeSummary }>();
const t = useUiStrings();

const reflexive = computed(() => props.paradigm.kind === 'verb' && isReflexiveLemma(props.lexeme.lemma));
const withSie = (form: string) => (reflexive.value ? `${form} się` : form);

const tables = computed((): ParadigmTableData[] => {
  const paradigm = props.paradigm;
  if (paradigm.kind === 'noun') {
    return nounTables(t, paradigm);
  }
  if (paradigm.kind === 'adjective') {
    return adjectiveTables(t, paradigm);
  }
  if (paradigm.kind === 'verb') {
    return verbTables(t, paradigm, props.lexeme.discriminator);
  }
  // Tagged form lists are rendered by the template's own table.
  return [];
});

const lines = computed((): ParadigmLine[] => {
  if (props.paradigm.kind === 'verb') {
    return props.paradigm.infinitive.length > 0 ? [{ key: 'infinitive', label: t.details.paradigm.infinitive, forms: props.paradigm.infinitive }] : [];
  }
  if (props.paradigm.kind === 'adjective') {
    return adjectiveLines(t, props.paradigm);
  }
  return [];
});

const hasContent = computed(() => tables.value.length > 0 || lines.value.length > 0 || (props.paradigm.kind === 'list' && props.paradigm.forms.length > 0));
</script>
