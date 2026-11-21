/**
 * In-process single-flight (ARCHITECTURE 9.3 step 4, plan P-11): concurrent
 * calls with the same key share one execution. Keys are per user, so only one
 * user's double submits (double click, two tabs) are joined.
 *
 * The entry is registered synchronously, before the first `await` of the
 * leader, so two callers in the same process can never both become leader.
 * `run` must not reject: it returns an outcome value that followers inherit.
 */
export type SingleFlight<T> = Readonly<{
  /** Returns the shared outcome and whether this caller led (`leader`) or joined (`follower`). */
  join(key: string, run: () => Promise<T>): Promise<Readonly<{ outcome: T; role: 'leader' | 'follower' }>>;
  /** Number of executions in progress (tests and diagnostics). */
  size(): number;
}>;

export function createSingleFlight<T>(): SingleFlight<T> {
  const inFlight = new Map<string, Promise<T>>();
  return {
    async join(key, run) {
      const existing = inFlight.get(key);
      if (existing) {
        return { outcome: await existing, role: 'follower' };
      }
      const leader = run();
      inFlight.set(key, leader);
      try {
        return { outcome: await leader, role: 'leader' };
      }
      finally {
        if (inFlight.get(key) === leader) {
          inFlight.delete(key);
        }
      }
    },
    size: () => inFlight.size,
  };
}
