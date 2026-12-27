<template>
  <UModal
    v-model:open="open"
    :title="t.vocabulary.delete.title"
    :description="t.vocabulary.delete.description(item.frontText)"
  >
    <UButton
      icon="i-lucide-trash-2"
      color="error"
      :variant="compact ? 'ghost' : 'outline'"
      :aria-label="t.vocabulary.delete.openFor(item.frontText)"
      :disabled="!hydrated"
      data-testid="delete-open"
    >
      <span v-if="!compact">{{ t.vocabulary.delete.open }}</span>
    </UButton>

    <template #body>
      <UAlert
        v-if="failed"
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        :description="t.vocabulary.delete.failed"
        role="alert"
      />
    </template>

    <template #footer="{ close }">
      <div class="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <UButton
          color="neutral"
          variant="ghost"
          class="justify-center"
          @click="close"
        >
          {{ t.vocabulary.delete.cancel }}
        </UButton>
        <UButton
          color="error"
          icon="i-lucide-trash-2"
          class="justify-center"
          :loading="deleting"
          :disabled="deleting"
          data-testid="delete-confirm"
          @click="onDelete"
        >
          {{ t.vocabulary.delete.confirm }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { VocabularyItemResponse } from '#shared/contracts/vocabulary';

// Deleting an item removes its card and review history (US-14), so it always
// asks first. An item that is already gone counts as deleted.
const props = defineProps<{ item: Pick<VocabularyItemResponse, 'id' | 'frontText'>; compact?: boolean }>();
const emit = defineEmits<{ deleted: [] }>();

const t = useUiStrings();
const toast = useToast();
const hydrated = useHydrated();
const { remove } = useVocabularyApi();

const open = ref(false);
const deleting = ref(false);
const failed = ref(false);

watch(open, (isOpen) => {
  if (isOpen) {
    failed.value = false;
  }
});

async function onDelete() {
  if (deleting.value) {
    return;
  }
  deleting.value = true;
  try {
    const result = await remove(props.item.id);
    if (result.ok || result.failure.status === 404) {
      open.value = false;
      toast.add({ title: t.vocabulary.delete.done, color: 'success', icon: 'i-lucide-check' });
      emit('deleted');
    }
    else {
      failed.value = true;
    }
  }
  finally {
    deleting.value = false;
  }
}
</script>
