<template>
  <form
    role="search"
    novalidate
    :data-testid="`${testId}-form`"
    @submit.prevent="onSubmit"
  >
    <UFormField
      :label="label"
      name="q"
      :error="error ?? undefined"
      :ui="labelHidden ? { label: 'sr-only', container: 'mt-0' } : { label: 'text-xs font-semibold uppercase tracking-[0.12em] text-muted', container: 'mt-2.5' }"
    >
      <UInput
        ref="field"
        v-model="draft"
        type="search"
        size="xl"
        icon="i-lucide-search"
        lang="pl"
        :placeholder="t.search.placeholder"
        autocomplete="off"
        autocapitalize="off"
        :spellcheck="false"
        enterkeyhint="search"
        class="w-full"
        :ui="{
          base: ['rounded-2xl pe-16 text-ellipsis shadow-[0_8px_30px_rgba(15,23,42,.06)]', large ? 'h-16 ps-14 sm:h-17 sm:text-[17px]' : 'h-13 ps-12'],
          leading: large ? 'ps-5' : 'ps-4.5',
          leadingIcon: large ? 'size-5.5' : 'size-5',
          trailing: large ? 'pe-2.5' : 'pe-1.5',
        }"
        :data-testid="`${testId}-input`"
      >
        <template #trailing>
          <UButton
            type="submit"
            icon="i-lucide-arrow-right"
            :aria-label="t.search.submit"
            :loading="loading && hydrated"
            :disabled="!hydrated || loading"
            :class="large ? '' : 'size-10 min-h-10 min-w-10'"
            :data-testid="`${testId}-submit`"
          />
        </template>
      </UInput>
    </UFormField>
  </form>
</template>

<script setup lang="ts">
import { LOOKUP_QUERY_MAX_CODE_POINTS } from '#shared/contracts/dictionary-api';
import { prepareSearchQuery } from '#shared/dictionary/search-query';

// The word search field with its button inside. It checks the text the way the
// lookup does and hands over the prepared query; the parent decides what to do.
const { label, labelHidden = false, testId, large = false, loading = false } = defineProps<{
  label: string;
  /** Only for screen readers, where the page title already says it. */
  labelHidden?: boolean;
  /** Prefix of the test ids of the form, input, and button. */
  testId: string;
  large?: boolean;
  loading?: boolean;
}>();
const emit = defineEmits<{ search: [query: string] }>();

const t = useUiStrings();
const hydrated = useHydrated();
const field = useTemplateRef('field');

/** The text in the field, and why the last one was rejected. Both optional to bind. */
const draft = defineModel<string>({ default: '' });
const problem = defineModel<'empty' | 'too_long' | null>('problem', { default: null });
const error = computed(() => {
  switch (problem.value) {
    case 'empty':
      return t.search.invalid.empty;
    case 'too_long':
      return t.search.invalid.tooLong(LOOKUP_QUERY_MAX_CODE_POINTS);
    default:
      return null;
  }
});

defineExpose({ select: () => field.value?.inputRef?.select() });

function onSubmit() {
  const prepared = prepareSearchQuery(draft.value);
  if (!prepared.ok) {
    problem.value = prepared.reason;
    return;
  }
  problem.value = null;
  emit('search', prepared.query);
}
</script>
