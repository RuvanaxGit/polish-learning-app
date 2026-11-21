import type { ReportResponse } from '#shared/contracts/dictionary-api';
import { reportRequestSchema } from '#shared/contracts/dictionary-api';

// "Report a problem" (US-04, plan 4.5). Idempotent per user and target while
// the report is open: 201 for a new report, 200 for the caller's existing one.
export default defineApiHandler(async (event): Promise<ReportResponse> => {
  const { userId } = await requireUser(event);
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  const { targetType, targetId, reason } = parseRequest(reportRequestSchema, await readJsonBody(event));
  const { id, created } = await useContainer().dictionary.reportContent({ userId, targetType, targetId, reason });
  setResponseStatus(event, created ? 201 : 200);
  return { id };
});
