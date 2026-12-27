<template>
  <div class="mx-auto max-w-[1100px]">
    <p
      class="mb-2 text-sm font-medium text-primary"
      data-testid="dashboard-date"
    >
      {{ formatToday(today, me?.settings.effectiveTimezone) }}
    </p>
    <h1
      class="page-title wrap-break-word"
      lang="pl"
      data-testid="greeting"
    >
      {{ t.dashboard.greeting(me?.user.name ?? '') }}
    </h1>
    <p class="mt-2 text-sm text-muted sm:text-base">
      {{ t.dashboard.subtitle }}
    </p>

    <SearchBox
      large
      :label="t.dashboard.searchLabel"
      test-id="dashboard-search"
      class="mt-8 max-w-3xl md:mt-10"
      @search="onSearch"
    />

    <div
      class="mt-8"
      data-testid="dashboard-review"
    >
      <div
        v-if="status === 'loading'"
        class="grid gap-5 lg:grid-cols-[1.55fr_1fr]"
        :aria-label="t.dashboard.review.loading"
        aria-busy="true"
        data-testid="dashboard-loading"
      >
        <USkeleton class="h-72 rounded-[22px]" />
        <USkeleton class="h-72 rounded-[22px]" />
      </div>

      <UAlert
        v-else-if="status === 'error'"
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        :description="t.dashboard.review.loadFailed"
        :actions="[{ label: t.dashboard.review.tryAgain, color: 'neutral', variant: 'outline', onClick: load }]"
        data-testid="dashboard-error"
      />

      <UAlert
        v-else-if="status === 'timezone'"
        color="warning"
        variant="subtle"
        icon="i-lucide-globe"
        :title="t.review.timezone.title"
        :description="t.review.timezone.description"
        :actions="[{ label: t.review.timezone.action, color: 'neutral', variant: 'outline', to: '/settings' }]"
        data-testid="dashboard-timezone"
      />

      <div
        v-else-if="counts"
        class="grid gap-5 lg:grid-cols-[1.55fr_1fr]"
        data-testid="dashboard-counts"
      >
        <section
          class="relative flex flex-col overflow-hidden rounded-[22px] bg-night p-6 text-white shadow-[0_12px_35px_rgba(40,39,75,.18)] sm:p-8"
          aria-labelledby="daily-review-heading"
        >
          <div
            class="absolute -right-16 -top-20 size-56 rounded-full border border-white/10"
            aria-hidden="true"
          />
          <div
            class="absolute -right-6 -top-10 size-36 rounded-full border border-white/10"
            aria-hidden="true"
          />
          <p class="relative mb-8 self-start rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-widest text-primary-100">
            {{ t.dashboard.review.label }}
          </p>
          <h2
            id="daily-review-heading"
            class="relative text-2xl font-semibold tracking-[-0.03em]"
          >
            <span data-testid="dashboard-count-due">{{ counts.due }}</span>
            {{ t.dashboard.review.due(counts.due) }}
          </h2>
          <p
            v-if="counts.due > 0"
            class="relative mt-2 max-w-sm text-sm leading-6 text-primary-100/75"
          >
            {{ t.dashboard.review.ready }}
          </p>
          <p
            v-else-if="counts.learning > 0"
            class="relative mt-2 max-w-sm text-sm leading-6 text-primary-100/75"
          >
            {{ t.dashboard.review.learningOnly }}
          </p>
          <p
            v-else
            class="relative mt-2 max-w-md text-sm leading-6 text-primary-100/75"
            data-testid="dashboard-nothing-due"
          >
            {{ t.dashboard.review.nothingDue }}
            <NuxtLink
              to="/search"
              class="rounded-sm font-medium text-white underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-white"
            >
              {{ t.dashboard.review.goToSearch }}
            </NuxtLink>
          </p>
          <div class="relative mt-auto pt-8">
            <UButton
              to="/review"
              color="neutral"
              trailing-icon="i-lucide-arrow-right"
              class="min-h-11 bg-white px-5 text-primary-950 shadow-sm hover:bg-primary-50 focus-visible:outline-white active:bg-primary-50"
              data-testid="dashboard-start-review"
            >
              {{ t.dashboard.review.start }}
            </UButton>
          </div>
        </section>

        <section
          class="rounded-[22px] border border-amber-200/60 bg-cream p-6 sm:p-7"
          aria-labelledby="today-heading"
        >
          <div class="flex items-center gap-3">
            <span
              class="grid size-11 shrink-0 place-items-center rounded-2xl bg-amber-100 text-amber-700"
              aria-hidden="true"
            >
              <UIcon
                name="i-lucide-calendar-check"
                class="size-5.5"
              />
            </span>
            <h2
              id="today-heading"
              class="text-lg font-semibold tracking-[-0.02em] text-highlighted"
            >
              {{ t.dashboard.today.heading }}
            </h2>
          </div>
          <dl class="mt-5 divide-y divide-amber-200/60">
            <div
              v-for="count in todayCounts"
              :key="count.key"
              class="grid grid-cols-[1fr_auto] items-center gap-x-4 py-4 first:pt-0 last:pb-0"
            >
              <dt class="text-sm font-medium text-default">
                {{ count.label }}
              </dt>
              <dd
                class="row-span-2 text-3xl font-semibold tracking-[-0.04em] text-highlighted tabular-nums"
                :data-testid="`dashboard-count-${count.key}`"
              >
                {{ count.value }}
              </dd>
              <dd class="mt-1 text-xs text-muted">
                {{ count.hint }}
              </dd>
            </div>
          </dl>
          <p
            v-if="counts.newRemaining === 0"
            class="mt-4 text-xs text-warning-800"
            data-testid="dashboard-limit-reached"
          >
            {{ t.dashboard.today.limitReached }}
            <NuxtLink
              to="/settings"
              class="rounded-sm font-semibold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-primary"
            >
              {{ t.dashboard.today.changeLimit }}
            </NuxtLink>
          </p>
        </section>
      </div>
    </div>

    <DashboardRecentlySaved class="mt-9" />
  </div>
</template>

<script setup lang="ts">
// Dashboard: the default authenticated landing page (D-18); it links to review
// and never redirects there. The counts are shared with the navigation and
// loaded by the default layout (`useReviewCounts`); they come from the review
// queue, so they match the review page (D-62). "New cards left" is the
// remaining daily allowance, not the number of New cards the user has.
// The search field only opens the search page (`/search?q=`), which does the
// lookup. Statistics are Phase 5; the prototype's streak card belongs in the
// place of the "Today" card.

const t = useUiStrings();
const { me } = useCurrentUser();
const { status, counts, load } = useReviewCounts();
const today = new Date();

useHead({ title: `${t.dashboard.title} · ${t.app.name}` });

function onSearch(query: string) {
  void navigateTo({ path: '/search', query: { q: query } });
}

const todayCounts = computed(() => (counts.value
  ? [
      { key: 'learning', label: t.dashboard.today.learning, hint: t.dashboard.today.learningHint, value: counts.value.learning },
      { key: 'new', label: t.dashboard.today.newRemaining, hint: t.dashboard.today.newRemainingHint, value: counts.value.newRemaining },
    ]
  : []));
</script>
