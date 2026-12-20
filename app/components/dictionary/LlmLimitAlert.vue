<template>
  <UAlert
    :color="view.color"
    variant="subtle"
    :icon="view.icon"
    :title="view.title"
    :description="view.description"
    :actions="retry && view.retryable ? [{ label: t.search.tryAgain, color: 'neutral', variant: 'outline', onClick: retry }] : undefined"
    role="alert"
    data-testid="llm-alert"
    :data-kind="view.kind"
  />
</template>

<script setup lang="ts">
import type { ApiFailure } from '~/utils/fetch-error';

// The message for a failed lookup or details request (PRD US-12). Quota
// messages show the reset time in the user's time zone. Retrying is always a
// user action, never automatic (a retry may be a paid call).
const props = defineProps<{
  failure: ApiFailure;
  bucket: 'lookup' | 'details';
  /** Offered for failures where trying again can help (provider failure, network). */
  retry?: () => void;
}>();

const t = useUiStrings();
const { me } = useCurrentUser();

type View = Readonly<{ kind: string; color: 'warning' | 'error' | 'neutral'; icon: string; title: string; description?: string; retryable: boolean }>;

const view = computed((): View => {
  const { status, error } = props.failure;
  if (status === 429 && error?.code === 'quota_exceeded') {
    const time = error.resetsAt ? formatResetTime(error.resetsAt, me.value?.settings.effectiveTimezone) : null;
    const title = time === null ? t.limits.quotaNoTime : (props.bucket === 'lookup' ? t.limits.lookupQuota(time) : t.limits.detailsQuota(time));
    return { kind: 'quota', color: 'warning', icon: 'i-lucide-hourglass', title, description: t.limits.cachedStillWork, retryable: false };
  }
  if (status === 503) {
    return { kind: 'unavailable', color: 'warning', icon: 'i-lucide-cloud-off', title: t.limits.unavailable, description: t.limits.cachedStillWork, retryable: false };
  }
  if (status === 502) {
    return { kind: 'failed', color: 'error', icon: 'i-lucide-circle-alert', title: t.limits.failed, retryable: true };
  }
  return { kind: 'error', color: 'error', icon: 'i-lucide-circle-alert', title: t.errors.generic, retryable: true };
});
</script>
