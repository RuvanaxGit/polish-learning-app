import { z } from 'zod';
import { translationLanguageSchema } from '../../../../../shared/contracts/settings';
import { NotFoundError, ValidationError } from '../../../shared/errors';
import { REPORT_TARGET_TYPES } from './ports';
import type { DictionaryLlm, DictionaryRepository, ReportRepository, ReportTargetType } from './ports';

export const MAX_REPORT_REASON_LENGTH = 500;

export type ReportContentInput = Readonly<{
  userId: string;
  targetType: string;
  /** A uuid; `<lexemeId>:<language>` for a translation; the details cache entry id for details (plan 4.5). */
  targetId: string;
  reason?: string | null;
}>;

const uuidSchema = z.uuid();

function parseReason(reason: string | null | undefined): string | null {
  if (reason === undefined || reason === null) {
    return null;
  }
  const trimmed = reason.trim();
  if (trimmed === '') {
    return null;
  }
  if ([...trimmed].length > MAX_REPORT_REASON_LENGTH) {
    throw new ValidationError('Invalid report', [{ path: 'reason', message: `At most ${MAX_REPORT_REASON_LENGTH} characters` }]);
  }
  return trimmed;
}

/**
 * "Report a problem" (US-04, plan 4.5). The target must exist (404 otherwise;
 * a malformed id is a 400). One open report per user and target: reporting
 * again returns the existing report (`created: false`).
 */
export function reportContent(deps: Readonly<{ repository: DictionaryRepository; reports: ReportRepository; llm: DictionaryLlm }>) {
  async function targetExists(targetType: ReportTargetType, targetId: string): Promise<boolean> {
    switch (targetType) {
      case 'lexeme':
        return (await deps.repository.findLexeme(targetId)) !== null;
      case 'word_form':
        return deps.repository.wordFormExists(targetId);
      case 'translation': {
        const [lexemeId = '', language = ''] = targetId.split(':');
        return deps.repository.translationExists(lexemeId, translationLanguageSchema.parse(language));
      }
      case 'details':
        return deps.llm.cacheEntryExists(targetId, 'details');
    }
  }

  function validTargetId(targetType: ReportTargetType, targetId: string): boolean {
    if (targetType !== 'translation') {
      return uuidSchema.safeParse(targetId).success;
    }
    const parts = targetId.split(':');
    return parts.length === 2 && uuidSchema.safeParse(parts[0]).success && translationLanguageSchema.safeParse(parts[1]).success;
  }

  return async (input: ReportContentInput): Promise<Readonly<{ id: string; created: boolean }>> => {
    const targetType = (REPORT_TARGET_TYPES as readonly string[]).includes(input.targetType) ? input.targetType as ReportTargetType : null;
    if (targetType === null) {
      throw new ValidationError('Invalid report', [{ path: 'targetType', message: 'Unknown target type' }]);
    }
    if (!validTargetId(targetType, input.targetId)) {
      throw new ValidationError('Invalid report', [{ path: 'targetId', message: 'Malformed target id' }]);
    }
    const reason = parseReason(input.reason);
    if (!(await targetExists(targetType, input.targetId))) {
      throw new NotFoundError('report target not found');
    }
    return deps.reports.createOrFindOpen({ userId: input.userId, targetType, targetId: input.targetId, reason });
  };
}
