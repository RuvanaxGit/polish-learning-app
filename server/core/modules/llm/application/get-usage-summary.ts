import type { Clock } from '../../../shared/clock';
import type { LlmLimits } from '../domain/quota';
import { usageWindows } from '../domain/quota';
import { summarizeUsage } from '../domain/usage-summary';
import type { UsageSummary } from '../domain/usage-summary';
import type { LlmStore } from './ports';

/**
 * The caller's usage in the current UTC day (GET /api/llm/usage, plan P-6).
 * Read only: it never reserves, records, or changes accounting. `userId`
 * comes from the authenticated session; only that user's rows are summed.
 */
export function getUsageSummary(deps: Readonly<{ store: Pick<LlmStore, 'readUsage'>; clock: Clock; enabled: boolean; limits: LlmLimits }>) {
  return async (userId: string): Promise<UsageSummary> => {
    const windows = usageWindows(deps.clock.now());
    const snapshot = await deps.store.readUsage(userId, windows);
    return summarizeUsage(snapshot, deps.limits, deps.enabled, windows);
  };
}
