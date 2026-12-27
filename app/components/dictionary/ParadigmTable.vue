<template>
  <div class="space-y-2">
    <h3
      :id="headingId"
      class="text-sm font-medium text-default"
      :class="titleHidden ? 'sr-only' : ''"
    >
      {{ title }}
    </h3>
    <!-- Scrolls sideways on narrow screens; focusable so keyboard users can scroll it too.
         `relative` makes it the containing block of the absolutely positioned
         sr-only labels inside, so they are clipped and can't widen the page. -->
    <div
      class="relative max-w-full overflow-x-auto rounded-xl border border-default"
      role="region"
      :aria-labelledby="headingId"
      tabindex="0"
      data-testid="paradigm-table"
    >
      <table class="min-w-full text-sm">
        <thead class="bg-elevated">
          <tr>
            <th
              scope="col"
              class="sticky left-0 bg-elevated px-3 py-2 text-left font-medium text-muted"
            >
              {{ rowHeader }}
            </th>
            <th
              v-for="column in columns"
              :key="column.key"
              scope="col"
              class="px-3 py-2 text-left font-medium text-muted whitespace-nowrap"
            >
              {{ column.label }}
            </th>
          </tr>
        </thead>
        <tbody class="divide-y divide-default">
          <tr
            v-for="row in rows"
            :key="row.key"
          >
            <th
              scope="row"
              class="sticky left-0 bg-default px-3 py-2 text-left font-normal text-muted whitespace-nowrap"
            >
              {{ row.label }}
            </th>
            <td
              v-for="column in columns"
              :key="column.key"
              class="px-3 py-2 align-top"
            >
              <template v-if="hasForms(row.cells[column.key])">
                <div
                  v-for="(part, index) in row.cells[column.key]"
                  :key="index"
                  class="whitespace-nowrap"
                >
                  <span lang="pl">{{ display(part.forms) }}</span>
                  <span
                    v-if="part.note"
                    class="ml-1 text-xs text-muted"
                  >({{ part.note }})</span>
                </div>
              </template>
              <template v-else>
                <span
                  aria-hidden="true"
                  class="text-dimmed"
                >—</span>
                <span class="sr-only">{{ t.details.missingForm }}</span>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { ParadigmTableRow } from '~/utils/paradigm-tables';

const props = defineProps<{
  title: string;
  /** The section around the table already shows the same title. */
  titleHidden?: boolean;
  rowHeader: string;
  columns: readonly Readonly<{ key: string; label: string }>[];
  rows: readonly ParadigmTableRow[];
  /** Reflexive verbs: forms are stored without "się" and shown with it. */
  reflexive?: boolean;
}>();

const t = useUiStrings();
const headingId = useId();

function hasForms(cell: ParadigmTableRow['cells'][string]): boolean {
  return cell !== undefined && cell.some(part => part.forms.length > 0);
}

function display(forms: readonly string[]): string {
  return forms.map(form => (props.reflexive ? `${form} się` : form)).join(' / ');
}
</script>
