import type { ReviewQueueResponse } from '#shared/contracts/review';

type ReviewCounts = ReviewQueueResponse['counts'];
type ReviewCountsState = Readonly<{
  status: 'loading' | 'error' | 'timezone' | 'ready';
  /** Kept while a refresh runs; null until the first answer and after a failure. */
  counts: ReviewCounts | null;
}>;

// Order of requests and results, so a slow older response never replaces newer
// counts. Only changed in the browser, where there is one app instance.
let sequence = 0;
let appliedSequence = 0;

/**
 * Today's review counts, shared by the navigation badge, the new-cards card,
 * and the dashboard, so they always agree. The default layout loads them on
 * every navigation; the review page publishes the counts of its own queue
 * instead, so `/review` sends no extra request.
 */
export function useReviewCounts() {
  const api = useReviewApi();
  const { me } = useCurrentUser();
  const state = useState<ReviewCountsState>('review-counts', () => ({ status: 'loading', counts: null }));

  async function load() {
    const request = ++sequence;
    if (state.value.counts === null) {
      state.value = { status: 'loading', counts: null };
    }
    const result = await api.queue(0);
    if (request <= appliedSequence) {
      return;
    }
    if (result.ok) {
      appliedSequence = request;
      state.value = { status: 'ready', counts: result.data.counts };
    }
    // On 401 the API composable already goes to the login page.
    else if (result.failure.status !== 401) {
      appliedSequence = request;
      state.value = { status: conflictCode(result.failure) === 'timezone_unsupported' ? 'timezone' : 'error', counts: null };
    }
  }

  /** Publishes counts the caller has just received. Requests already running are ignored. */
  function set(counts: ReviewCounts) {
    appliedSequence = ++sequence;
    state.value = { status: 'ready', counts };
  }

  /** New cards introduced today out of the daily limit; null until the counts are known. */
  const newCardsToday = computed(() => {
    const limit = me.value?.settings.dailyNewLimit;
    if (state.value.counts === null || limit === undefined) {
      return null;
    }
    // A limit saved a moment ago can be lower than the remaining count still shown.
    return { used: Math.max(0, limit - state.value.counts.newRemaining), limit };
  });

  return {
    status: computed(() => state.value.status),
    counts: computed(() => state.value.counts),
    newCardsToday,
    load,
    set,
  };
}
