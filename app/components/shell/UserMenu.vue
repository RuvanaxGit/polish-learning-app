<template>
  <div
    v-if="me"
    class="flex items-center gap-3"
  >
    <UAvatar
      :alt="displayName"
      class="size-9 shrink-0 bg-inverted"
      :ui="{ fallback: 'text-xs font-semibold uppercase text-inverted' }"
      aria-hidden="true"
    />
    <div class="min-w-0 flex-1">
      <p class="truncate text-sm font-medium text-default">
        {{ displayName }}
      </p>
      <p
        class="truncate text-xs text-muted"
        :title="me.user.email"
      >
        {{ me.user.email }}
      </p>
    </div>
    <UDropdownMenu
      :items="items"
      :content="{ side: 'top', align: 'end' }"
    >
      <UButton
        icon="i-lucide-ellipsis"
        color="neutral"
        variant="ghost"
        size="sm"
        :aria-label="t.nav.account"
        :loading="signingOut"
        :disabled="!hydrated"
        data-testid="user-menu"
      />
      <template #sign-out-label="{ item }">
        <span data-testid="sign-out">{{ item.label }}</span>
      </template>
    </UDropdownMenu>
  </div>
</template>

<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui';

const t = useUiStrings();
const { me } = useCurrentUser();
const { signingOut, onSignOut } = useSignOut();
const hydrated = useHydrated();

const displayName = computed(() => me.value?.user.name || me.value?.user.email || '');
const items = [
  { label: t.nav.signOut, icon: 'i-lucide-log-out', slot: 'sign-out' as const, onSelect: () => void onSignOut() },
] satisfies DropdownMenuItem[];
</script>
