type NavLink = Readonly<{
  label: string;
  /** For the narrow tab bar. */
  shortLabel: string;
  /** Shown in the top row on desktop. */
  title: string;
  icon: string;
  to: string;
  /** Path prefixes of pages that belong to this link's section. */
  section: readonly string[];
}>;

/** The app's sections, shared by the sidebar, the tab bar, and the top row. */
export function useAppNav() {
  const t = useUiStrings();
  const route = useRoute();

  // Only pages that exist are linked; unbuilt features get no nav entry (D-20 rule).
  const links: readonly NavLink[] = [
    { label: t.nav.dashboard, shortLabel: t.nav.dashboard, title: t.nav.titles.dashboard, icon: 'i-lucide-house', to: '/', section: [] },
    // Dictionary entries are reached from search results, so they belong to the search section.
    { label: t.nav.search, shortLabel: t.nav.searchShort, title: t.nav.titles.search, icon: 'i-lucide-search', to: '/search', section: ['/dictionary/'] },
    { label: t.nav.vocabulary, shortLabel: t.nav.vocabularyShort, title: t.nav.vocabulary, icon: 'i-lucide-bookmark', to: '/vocabulary', section: ['/vocabulary/'] },
    { label: t.nav.review, shortLabel: t.nav.review, title: t.nav.titles.review, icon: 'i-lucide-layers', to: '/review', section: [] },
  ];
  const settingsLink: NavLink = { label: t.nav.settings, shortLabel: t.nav.settings, title: t.nav.settings, icon: 'i-lucide-settings', to: '/settings', section: [] };

  function isActive(link: NavLink): boolean {
    return route.path === link.to || link.section.some(prefix => route.path.startsWith(prefix));
  }

  const title = computed(() => [...links, settingsLink].find(isActive)?.title ?? '');

  return { links, settingsLink, isActive, title };
}
