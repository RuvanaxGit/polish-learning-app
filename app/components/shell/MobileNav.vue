<template>
  <nav
    :aria-label="t.nav.label"
    class="fixed inset-x-0 bottom-0 z-40 flex h-[calc(74px+env(safe-area-inset-bottom))] items-start justify-around border-t border-default bg-default/95 px-2 pb-[env(safe-area-inset-bottom)] pt-2 backdrop-blur lg:hidden"
    data-testid="mobile-nav"
  >
    <NuxtLink
      v-for="link in links"
      :key="link.to"
      :to="link.to"
      :aria-current="isActive(link) ? 'page' : undefined"
      class="relative flex min-h-11 min-w-17.5 flex-col items-center gap-1 rounded-lg py-1 text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-primary"
      :class="isActive(link) ? 'text-primary' : 'text-muted'"
    >
      <span
        v-if="isActive(link)"
        class="absolute -top-2 h-0.5 w-8 rounded-full bg-primary"
      />
      <UIcon
        :name="link.icon"
        class="size-5.25"
      />
      <span>{{ link.shortLabel }}</span>
      <ShellDueBadge
        v-if="link.to === '/review'"
        class="absolute left-1/2 top-0 ml-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-semibold text-inverted tabular-nums"
      />
    </NuxtLink>
  </nav>
</template>

<script setup lang="ts">
const t = useUiStrings();
const { links, isActive } = useAppNav();
</script>
