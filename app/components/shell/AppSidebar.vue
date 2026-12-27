<template>
  <aside
    class="fixed inset-y-0 left-0 z-30 hidden w-62.5 flex-col overflow-y-auto border-r border-default/80 bg-sidebar px-4 pb-5 pt-6 lg:flex"
    data-testid="sidebar"
  >
    <ShellAppLogo class="mx-3 self-start" />

    <nav
      :aria-label="t.nav.label"
      class="mt-10 space-y-1"
    >
      <NuxtLink
        v-for="link in links"
        :key="link.to"
        :to="link.to"
        :aria-current="isActive(link) ? 'page' : undefined"
        :class="linkClass(link)"
      >
        <UIcon
          :name="link.icon"
          class="size-4.75 shrink-0"
        />
        {{ link.label }}
        <ShellDueBadge
          v-if="link.to === '/review'"
          class="ml-auto rounded-full bg-primary-100 px-2 py-0.5 text-[11px] font-semibold text-primary-700 tabular-nums"
        />
      </NuxtLink>
    </nav>

    <div class="mt-auto pt-6">
      <ShellNewCardsToday class="mx-1 mb-4" />
      <NuxtLink
        :to="settingsLink.to"
        :aria-current="isActive(settingsLink) ? 'page' : undefined"
        :class="linkClass(settingsLink)"
      >
        <UIcon
          :name="settingsLink.icon"
          class="size-4.75 shrink-0"
        />
        {{ settingsLink.label }}
      </NuxtLink>
      <ShellUserMenu class="mt-3 border-t border-default/70 px-3 pt-5" />
    </div>
  </aside>
</template>

<script setup lang="ts">
const t = useUiStrings();
const { links, settingsLink, isActive } = useAppNav();

function linkClass(link: typeof settingsLink): string {
  return [
    'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary',
    isActive(link)
      ? 'bg-default text-primary-700 shadow-[0_1px_3px_rgba(15,23,42,.07)] ring-1 ring-default/80'
      : 'text-muted hover:bg-default/70 hover:text-highlighted',
  ].join(' ');
}
</script>
