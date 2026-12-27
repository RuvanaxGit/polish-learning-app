<template>
  <div class="min-h-dvh">
    <ShellAppSidebar />
    <div class="lg:pl-62.5">
      <ShellAppTopbar :class="fullScreen ? 'max-lg:hidden' : ''" />
      <!-- Pages set their own maximum width. The bottom padding clears the tab bar,
           which the review page does not have. -->
      <main
        :class="fullScreen
          ? 'flex min-h-dvh flex-col px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-[max(12px,env(safe-area-inset-top))] sm:px-6 lg:block lg:min-h-0 lg:px-8 lg:pb-10 lg:pt-1'
          : 'px-5 pb-28 pt-6 md:px-8 md:pt-8 lg:pb-12 xl:px-10'"
      >
        <slot />
      </main>
    </div>
    <ShellMobileNav v-if="!fullScreen" />
  </div>
</template>

<script setup lang="ts">
const route = useRoute();
const { me } = useCurrentUser();
const { load } = useReviewCounts();

/** Below `lg`, a review session has the whole screen; "End review" leads out of it. */
const fullScreen = computed(() => route.path === '/review');

// Browser only, so the counts are fresh on every visit. The review page
// publishes the counts of its own queue.
function refreshCounts() {
  if (route.path !== '/review') {
    void load();
  }
}

onMounted(refreshCounts);
watch(() => route.path, refreshCounts);
// Both settings change today's numbers. `me` is null while signing out.
watch(() => [me.value?.settings.dailyNewLimit, me.value?.settings.effectiveTimezone], () => {
  if (me.value) {
    refreshCounts();
  }
});
</script>
