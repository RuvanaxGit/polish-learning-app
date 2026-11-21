import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../../../db/client';
import { contentReports } from '../../../db/schema/dictionary';
import type { ReportRepository } from '../application/ports';

export function createDrizzleReportRepository(db: Database): ReportRepository {
  return {
    async createOrFindOpen(report) {
      // Insert-then-select: concurrent duplicate reports can't race past the
      // partial unique index (one open report per user and target).
      const [inserted] = await db.insert(contentReports)
        .values({ userId: report.userId, targetType: report.targetType, targetId: report.targetId, reason: report.reason })
        .onConflictDoNothing({ target: [contentReports.userId, contentReports.targetType, contentReports.targetId], where: sql`status = 'open'` })
        .returning({ id: contentReports.id });
      if (inserted) {
        return { id: inserted.id, created: true };
      }

      const [existing] = await db.select({ id: contentReports.id }).from(contentReports)
        .where(and(eq(contentReports.userId, report.userId), eq(contentReports.targetType, report.targetType), eq(contentReports.targetId, report.targetId), eq(contentReports.status, 'open')))
        .limit(1);
      if (!existing) {
        throw new Error('open report missing after conflict');
      }
      return { id: existing.id, created: false };
    },
  };
}
