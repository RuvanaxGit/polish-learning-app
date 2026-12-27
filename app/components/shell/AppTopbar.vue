<template>
  <header class="flex h-17 items-center justify-between border-b border-default/70 bg-default/70 px-5 md:px-8 lg:border-0 lg:bg-transparent xl:px-10">
    <ShellAppLogo class="lg:hidden" />
    <p
      class="hidden text-sm font-medium text-muted lg:block"
      data-testid="section-title"
    >
      {{ title }}
    </p>

    <div class="flex items-center gap-2.5">
      <UButton
        color="neutral"
        variant="outline"
        size="sm"
        class="hidden rounded-lg font-medium text-muted shadow-sm sm:flex"
        :disabled="!hydrated"
        data-testid="quick-search"
        @click="open"
      >
        {{ t.nav.quickSearch }}
        <span class="flex gap-0.5">
          <UKbd
            value="meta"
            size="sm"
          />
          <UKbd
            value="K"
            size="sm"
          />
        </span>
      </UButton>

      <USlideover
        v-model:open="menuOpen"
        :title="t.nav.menu"
        :description="me?.user.email"
      >
        <UButton
          icon="i-lucide-menu"
          color="neutral"
          variant="outline"
          class="rounded-full shadow-sm lg:hidden"
          :aria-label="t.nav.openMenu"
          :disabled="!hydrated"
          data-testid="mobile-menu"
        />
        <template #body>
          <div class="flex flex-col gap-2">
            <ShellNewCardsToday class="mb-2" />
            <UButton
              :to="settingsLink.to"
              :icon="settingsLink.icon"
              color="neutral"
              variant="ghost"
              @click="menuOpen = false"
            >
              {{ settingsLink.label }}
            </UButton>
            <UButton
              icon="i-lucide-log-out"
              color="neutral"
              variant="ghost"
              :loading="signingOut"
              data-testid="sign-out"
              @click="onSignOut"
            >
              {{ t.nav.signOut }}
            </UButton>
          </div>
        </template>
      </USlideover>
    </div>
  </header>
</template>

<script setup lang="ts">
const t = useUiStrings();
const route = useRoute();
const { me } = useCurrentUser();
const { title, settingsLink } = useAppNav();
const { open } = useQuickSearch();
const { signingOut, onSignOut } = useSignOut();
const hydrated = useHydrated();

const menuOpen = ref(false);
watch(() => route.path, () => {
  menuOpen.value = false;
});

// ⌘K on a Mac, Ctrl+K elsewhere. Matched by key position, so it also works
// while a Cyrillic keyboard layout is active.
defineShortcuts({
  meta_k: {
    usingInput: true,
    handler: () => {
      // An open dialog may hold unsaved text and keeps the focus to itself.
      if (!document.querySelector('[role="dialog"]')) {
        void open();
      }
    },
  },
}, { layoutIndependent: true });
</script>
