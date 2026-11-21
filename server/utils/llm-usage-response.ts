import type { LlmUsageResponse } from '../../shared/contracts/llm-usage';
import type { UsageSummary } from '../core/modules/llm/index';

/** Maps the llm module's usage summary to the HTTP contract (UTC day, ISO instants). */
export function toLlmUsageResponse(summary: UsageSummary): LlmUsageResponse {
  return {
    day: summary.dayStart.toISOString().slice(0, 10),
    resetsAt: summary.resetsAt.toISOString(),
    available: summary.available,
    lookups: { used: summary.lookups.used, limit: summary.lookups.limit, available: summary.lookups.available },
    details: { used: summary.details.used, limit: summary.details.limit, available: summary.details.available },
    tokens: { used: summary.tokens.used, limit: summary.tokens.limit },
  };
}
