<template>
  <NuxtLink
    to="/"
    class="flex items-center gap-3 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    lang="pl"
  >
    <span
      class="grid size-9 place-items-center rounded-xl bg-primary text-[15px] font-bold text-inverted shadow-[0_4px_12px_rgba(79,70,229,.25)]"
      aria-hidden="true"
    >Ł</span>
    <span class="text-[17px] font-semibold tracking-[-0.02em] text-highlighted">{{ t.app.name }}</span>
  </NuxtLink>
</template>

<script setup lang="ts">
const t = useUiStrings();
</script>
