<template>
  <section class="mx-auto flex w-full max-w-[780px] flex-1 flex-col">
    <h1 class="sr-only">
      {{ t.review.title }}
    </h1>
    <div class="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-x-3 sm:mb-5">
      <UButton
        to="/"
        icon="i-lucide-x"
        color="neutral"
        variant="link"
        class="-ml-2.5"
        data-testid="review-end"
      >
        {{ t.review.end }}
      </UButton>
      <!-- Today's counts in place of the prototype's "1 / 12": the queue has no session total. -->
      <dl
        v-if="queue"
        class="flex gap-3 text-sm sm:gap-4"
        :aria-label="t.review.counts.label"
        data-testid="review-counts"
      >
        <div
          v-for="count in counts"
          :key="count.key"
          class="flex items-baseline gap-1.5"
        >
          <dt class="text-muted">
            {{ count.label }}
          </dt>
          <dd
            class="font-semibold text-default tabular-nums"
            :data-testid="`review-count-${count.key}`"
          >
            {{ count.value }}
          </dd>
        </div>
      </dl>
    </div>

    <div
      v-if="status === 'loading'"
      class="flex flex-1 flex-col"
      aria-busy="true"
      data-testid="review-loading"
    >
      <span class="sr-only">{{ t.review.loading }}</span>
      <USkeleton class="flex-1 rounded-[22px] sm:rounded-[26px] lg:h-[390px] lg:flex-none" />
    </div>

    <UAlert
      v-else-if="status === 'error'"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      :title="t.review.loadFailed"
      :actions="[{ label: t.review.tryAgain, color: 'neutral', variant: 'outline', onClick: () => void load() }]"
      role="alert"
      data-testid="review-error"
    />

    <UAlert
      v-else-if="status === 'timezone'"
      color="warning"
      variant="subtle"
      icon="i-lucide-globe"
      :title="t.review.timezone.title"
      :description="t.review.timezone.description"
      :actions="[{ label: t.review.timezone.action, color: 'neutral', variant: 'outline', to: '/settings' }]"
      role="alert"
      data-testid="review-timezone"
    />

    <div
      v-else-if="queue"
      class="flex flex-1 flex-col gap-3 sm:gap-5"
    >
      <UAlert
        v-if="notice"
        color="warning"
        variant="subtle"
        icon="i-lucide-refresh-cw"
        :description="notice"
        role="status"
        :close="true"
        data-testid="review-notice"
        @update:open="notice = null"
      />

      <template v-if="current">
        <ReviewCard
          :card="current"
          :revealed="revealed"
          :current-language="currentLanguage"
        >
          <template #action>
            <UButton
              size="xl"
              class="mx-auto flex w-full max-w-xs justify-center"
              :disabled="!hydrated"
              data-testid="review-reveal"
              @click="reveal"
            >
              {{ t.review.reveal }}
            </UButton>
            <p class="mt-2 hidden text-center text-[11px] text-muted sm:block">
              {{ t.review.revealHint }}
            </p>
          </template>
        </ReviewCard>

        <UAlert
          v-if="failedRequest"
          color="error"
          variant="subtle"
          icon="i-lucide-wifi-off"
          :description="t.review.answerFailed"
          :actions="[{ label: t.review.retry, color: 'neutral', variant: 'outline', disabled: pending !== null, onClick: onRetry }]"
          role="alert"
          data-testid="review-answer-failed"
        />

        <div
          v-if="revealed"
          class="shrink-0 animate-reveal"
        >
          <p class="mb-2 text-center text-xs font-medium text-muted sm:mb-3">
            {{ t.review.ratePrompt }}
          </p>
          <ReviewRatingButtons
            :previews="current.previews"
            :server-now="queue.now"
            :pending="pending"
            :disabled="!hydrated || pending !== null"
            @rate="onRate"
          />
        </div>
      </template>

      <UCard
        v-else
        :ui="{ root: 'sm:rounded-[26px]', body: 'px-6 py-12 text-center sm:py-16' }"
        :data-testid="hasNoCards ? 'review-empty' : 'review-done'"
      >
        <span
          class="mx-auto grid size-12 place-items-center rounded-2xl bg-primary-50 text-primary"
          aria-hidden="true"
        >
          <UIcon
            :name="hasNoCards ? 'i-lucide-inbox' : 'i-lucide-circle-check'"
            class="size-5.5"
          />
        </span>
        <h2 class="mt-5 text-xl font-semibold tracking-[-0.02em] text-highlighted">
          {{ hasNoCards ? t.review.empty.title : t.review.done.title }}
        </h2>
        <p class="mt-2 text-sm leading-6 text-muted">
          {{ hasNoCards ? t.review.empty.description : t.review.done.description }}
        </p>
        <p
          v-if="queue.nextDueAt"
          class="mt-4 text-sm font-medium text-default"
          data-testid="review-next-due"
        >
          <span class="font-normal text-muted">{{ t.review.nextDue }}:</span>
          {{ ' ' }}
          <span :title="formatDateTime(queue.nextDueAt, timeZone)">{{ formatDueIn(queue.nextDueAt, new Date(queue.now), timeZone) ?? formatDateTime(queue.nextDueAt, timeZone) }}</span>
        </p>
        <p
          v-if="queue.counts.newRemaining === 0"
          class="mt-4 text-sm text-muted"
          data-testid="review-limit-reached"
        >
          {{ t.review.limitReached }}
        </p>
        <div class="mt-6 flex flex-col justify-center gap-2 sm:flex-row">
          <UButton
            to="/search"
            icon="i-lucide-search"
            class="justify-center px-5"
          >
            {{ t.review.goToSearch }}
          </UButton>
          <UButton
            v-if="queue.counts.newRemaining === 0"
            to="/settings"
            icon="i-lucide-settings"
            color="neutral"
            variant="outline"
            class="justify-center px-5"
          >
            {{ t.review.goToSettings }}
          </UButton>
        </div>
      </UCard>
    </div>
  </section>
</template>

<script setup lang="ts">
import { REVIEW_DURATION_MAX_MS } from '#shared/contracts/review';
import type { AnswerReviewRequest, QueueCardResponse, ReviewQueueResponse } from '#shared/contracts/review';

// The daily FSRS session (US-08). The screen is drawn only from the latest
// queue the server returned (D-55, plan 5.C): an answer's `review` is a record,
// never card state. One `clientReviewId` per shown card and version, reused
// when the learner sends the answer again. One answer is in flight at a time;
// a queue response older than the last one applied is dropped, and so is a card
// entry with a lower version than already seen. Refusals reload the queue.

type Rating = AnswerReviewRequest['rating'];
type Status = 'loading' | 'error' | 'timezone' | 'ready';

/** Waits longer than this for the next learning card are left to "Try again" or a reload. */
const AUTO_REFRESH_MAX_MS = 3_600_000;
/** After the due time, so the server sees the card as due despite request latency. */
const AUTO_REFRESH_MARGIN_MS = 1_000;

const t = useUiStrings();
const hydrated = useHydrated();
const { me } = useCurrentUser();
const api = useReviewApi();
const reviewCounts = useReviewCounts();

useHead({ title: `${t.review.title} · ${t.app.name}` });

const timeZone = computed(() => me.value?.settings.effectiveTimezone);
const currentLanguage = computed(() => me.value?.settings.translationLanguage);

const status = ref<Status>('loading');
const queue = ref<ReviewQueueResponse | null>(null);
const notice = ref<string | null>(null);
const revealed = ref(false);
const pending = ref<Rating | null>(null);
/** The submission whose response was lost: "Send again" repeats it unchanged. */
const failedRequest = ref<AnswerReviewRequest | null>(null);

const current = computed((): QueueCardResponse | null => queue.value?.cards[0] ?? null);
/**
 * No active card at all: a New card would be listed while slots remain, and any
 * other card is due now or sets `nextDueAt`. Otherwise it is "All done for now".
 */
const hasNoCards = computed(() => queue.value !== null && queue.value.cards.length === 0 && queue.value.nextDueAt === null
  && queue.value.counts.due === 0 && queue.value.counts.learning === 0 && queue.value.counts.newRemaining > 0);
const counts = computed(() => (queue.value
  ? [
      { key: 'due', label: t.review.counts.due, value: queue.value.counts.due },
      { key: 'learning', label: t.review.counts.learning, value: queue.value.counts.learning },
      { key: 'new', label: t.review.counts.newRemaining, value: queue.value.counts.newRemaining },
    ]
  : []));

// ---------------------------------------------------------------------------
// Applying queues in order

let sequence = 0;
let appliedSequence = 0;
let lastAnswerSequence = 0;
const seenVersions = new Map<string, number>();

function noteSeen(cardId: string, version: number) {
  seenVersions.set(cardId, Math.max(seenVersions.get(cardId) ?? 0, version));
}

/** Applies `next` unless a later response was applied already. */
function applyQueue(next: ReviewQueueResponse, requestSequence: number) {
  if (requestSequence <= appliedSequence) {
    return;
  }
  appliedSequence = requestSequence;
  const cards = next.cards.filter(card => card.version >= (seenVersions.get(card.cardId) ?? 0));
  for (const card of cards) {
    noteSeen(card.cardId, card.version);
  }
  queue.value = { ...next, cards };
  // The navigation shows the same numbers, without a request of its own.
  reviewCounts.set(next.counts);
  status.value = 'ready';
}

async function load() {
  const requestSequence = ++sequence;
  if (queue.value === null) {
    status.value = 'loading';
  }
  const result = await api.queue();
  // An answer sent after this request returns a fresher queue.
  if (requestSequence <= appliedSequence || requestSequence < lastAnswerSequence) {
    return;
  }
  if (result.ok) {
    applyQueue(result.data, requestSequence);
  }
  else if (conflictCode(result.failure) === 'timezone_unsupported') {
    status.value = 'timezone';
  }
  else if (result.failure.status !== 401) {
    status.value = 'error';
  }
}

onMounted(() => void load());

// ---------------------------------------------------------------------------
// The shown card

let clientReviewId = '';
let shownAt = 0;

watch(() => (current.value ? `${current.value.cardId}:${current.value.version}` : null), () => {
  revealed.value = false;
  failedRequest.value = null;
  clientReviewId = crypto.randomUUID();
  shownAt = performance.now();
}, { immediate: true });

function reveal() {
  if (current.value) {
    revealed.value = true;
  }
}

function onRate(rating: Rating) {
  const card = current.value;
  if (!card || !revealed.value || pending.value !== null) {
    return;
  }
  void submit({
    clientReviewId,
    cardId: card.cardId,
    expectedVersion: card.version,
    rating,
    durationMs: Math.min(REVIEW_DURATION_MAX_MS, Math.round(performance.now() - shownAt)),
  });
}

function onRetry() {
  if (failedRequest.value && pending.value === null) {
    void submit(failedRequest.value);
  }
}

const refusalMessages: Record<string, string> = {
  card_changed: t.review.conflict.card_changed,
  card_not_due: t.review.conflict.card_not_due,
  card_suspended: t.review.conflict.card_suspended,
  new_limit_reached: t.review.conflict.new_limit_reached,
  review_id_reused: t.review.conflict.review_id_reused,
};

async function submit(request: AnswerReviewRequest) {
  pending.value = request.rating;
  failedRequest.value = null;
  const requestSequence = ++sequence;
  lastAnswerSequence = requestSequence;
  const result = await api.answer(request);
  pending.value = null;

  if (result.ok) {
    notice.value = null;
    noteSeen(result.data.review.cardId, result.data.review.reviewedVersion + 1);
    if (result.data.queue) {
      applyQueue(result.data.queue, requestSequence);
    }
    else {
      status.value = 'timezone';
    }
    return;
  }

  const code = conflictCode(result.failure);
  if (code === 'timezone_unsupported') {
    status.value = 'timezone';
  }
  else if (code !== null || result.failure.status === 404) {
    // Refused: the card changed, is not due, or is gone. Show the server's queue.
    notice.value = code === null ? t.review.conflict.deleted : refusalMessages[code] ?? t.review.conflict.card_changed;
    await load();
  }
  else if (result.failure.status !== 401) {
    // The answer may or may not have been recorded; sending it again is safe (D-55).
    failedRequest.value = request;
  }
}

// ---------------------------------------------------------------------------
// Waiting for learning cards, timed against the server's clock

let refreshTimer: ReturnType<typeof setTimeout> | undefined;

watch(queue, (next) => {
  clearTimeout(refreshTimer);
  if (!next || next.cards.length > 0 || !next.nextDueAt) {
    return;
  }
  const wait = Date.parse(next.nextDueAt) - Date.parse(next.now);
  if (wait <= AUTO_REFRESH_MAX_MS) {
    refreshTimer = setTimeout(() => void load(), Math.max(0, wait) + AUTO_REFRESH_MARGIN_MS);
  }
});

// ---------------------------------------------------------------------------
// Keyboard: Space reveals, 1–4 rate (PRD US-08); never while typing.

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement
    && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
}

const keyRatings: Partial<Record<string, Rating>> = { 1: 1, 2: 2, 3: 3, 4: 4 };

function onKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target) || !current.value) {
    return;
  }
  if (event.key === ' ') {
    // A focused button or link handles Space itself.
    if (revealed.value || (event.target instanceof HTMLElement && event.target.closest('button, a'))) {
      return;
    }
    event.preventDefault();
    reveal();
  }
  else if (revealed.value) {
    const rating = keyRatings[event.key];
    if (rating !== undefined) {
      event.preventDefault();
      onRate(rating);
    }
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  clearTimeout(refreshTimer);
});
</script>
