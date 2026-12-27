<template>
  <UModal
    v-model:open="open"
    :title="t.report.title"
    :description="t.report.description"
  >
    <UButton
      icon="i-lucide-flag"
      color="neutral"
      variant="ghost"
      size="sm"
      class="justify-center"
      :class="$attrs.class"
      :disabled="!hydrated || allReported"
      data-testid="report-open"
    >
      {{ allReported ? t.report.alreadyReported : t.report.open }}
    </UButton>

    <template #body>
      <form
        :id="formId"
        class="space-y-4"
        @submit.prevent="onSend"
      >
        <UFormField
          v-if="targets.length > 1"
          :label="t.report.what"
          name="target"
        >
          <URadioGroup
            v-model="selected"
            :items="items"
            data-testid="report-targets"
          >
            <template #label="{ item }">
              <DictionaryReportTargetLabel
                :target="targetOf(item)"
                :reported="reported.has(targetOf(item)?.key ?? '')"
              />
            </template>
          </URadioGroup>
        </UFormField>
        <p
          v-else-if="targets[0]"
          class="text-sm"
        >
          <DictionaryReportTargetLabel
            :target="targets[0]"
            :reported="false"
          />
        </p>

        <UFormField
          :label="t.report.reason"
          name="reason"
          :hint="`${reasonLength} / ${REPORT_REASON_MAX_LENGTH}`"
          :error="reasonTooLong ? t.report.reasonTooLong(REPORT_REASON_MAX_LENGTH) : undefined"
        >
          <UTextarea
            v-model="reason"
            :placeholder="t.report.reasonPlaceholder"
            :rows="3"
            autoresize
            class="w-full"
            data-testid="report-reason"
          />
        </UFormField>

        <UAlert
          v-if="errorMessage"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          :description="errorMessage"
          role="alert"
          data-testid="report-error"
        />
      </form>
    </template>

    <template #footer="{ close }">
      <div class="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <UButton
          color="neutral"
          variant="outline"
          class="justify-center"
          @click="close"
        >
          {{ t.report.cancel }}
        </UButton>
        <UButton
          type="submit"
          :form="formId"
          icon="i-lucide-send"
          class="justify-center"
          :loading="sending"
          :disabled="sending || reasonTooLong || !selectedTarget || reported.has(selectedTarget.key)"
          data-testid="report-send"
        >
          {{ t.report.send }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { REPORT_REASON_MAX_LENGTH } from '#shared/contracts/dictionary-api';
import type { ReportTarget } from '~/utils/report-target';

// "Report a problem" (US-04). One report per open dialog; the send button is
// disabled while a request runs, and a reported target can't be sent again
// from this page (the server is idempotent per user and target as well).

defineOptions({ inheritAttrs: false });
const props = defineProps<{ targets: readonly ReportTarget[] }>();

const t = useUiStrings();
const toast = useToast();
const hydrated = useHydrated();
const { report } = useDictionaryApi();
const formId = useId();

const open = ref(false);
const selected = ref<string | undefined>(props.targets[0]?.key);
const reason = ref('');
const sending = ref(false);
const errorMessage = ref<string | null>(null);
const reported = ref(new Set<string>());

const items = computed(() => props.targets.map(target => ({
  value: target.key,
  label: target.label,
  disabled: reported.value.has(target.key),
})));
function targetOf(item: unknown): ReportTarget | undefined {
  const value = typeof item === 'object' && item !== null && 'value' in item ? item.value : undefined;
  return props.targets.find(target => target.key === value);
}
const selectedTarget = computed(() => props.targets.find(target => target.key === selected.value));
const allReported = computed(() => props.targets.length > 0 && props.targets.every(target => reported.value.has(target.key)));
const reasonLength = computed(() => [...reason.value.trim()].length);
const reasonTooLong = computed(() => reasonLength.value > REPORT_REASON_MAX_LENGTH);

watch(open, (isOpen) => {
  if (!isOpen) {
    return;
  }
  errorMessage.value = null;
  reason.value = '';
  if (!selected.value || reported.value.has(selected.value)) {
    selected.value = props.targets.find(target => !reported.value.has(target.key))?.key;
  }
});

async function onSend() {
  const target = selectedTarget.value;
  if (!target || sending.value || reasonTooLong.value || reported.value.has(target.key)) {
    return;
  }
  sending.value = true;
  errorMessage.value = null;
  try {
    const text = reason.value.trim();
    const result = await report({ targetType: target.type, targetId: target.id, ...(text === '' ? {} : { reason: text }) });
    if (result.ok) {
      reported.value = new Set([...reported.value, target.key]);
      open.value = false;
      toast.add({ title: t.report.sent, color: 'success', icon: 'i-lucide-check' });
    }
    else {
      errorMessage.value = result.failure.status === 404 ? t.report.notFound : t.report.failed;
    }
  }
  finally {
    sending.value = false;
  }
}
</script>
