/** Opens the search page with the cursor in its field, from anywhere in the app. */
export function useQuickSearch() {
  const route = useRoute();
  const focusRequested = useState('quick-search-focus', () => false);

  async function open() {
    focusRequested.value = true;
    if (route.path !== '/search') {
      await navigateTo('/search');
    }
  }

  /** For the search page: calls `focus` when it was opened, or asked again, by quick search. */
  function onFocusRequested(focus: () => void) {
    const handle = () => {
      if (focusRequested.value) {
        focusRequested.value = false;
        focus();
      }
    };
    onMounted(handle);
    watch(focusRequested, handle, { flush: 'post' });
  }

  return { open, onFocusRequested };
}
