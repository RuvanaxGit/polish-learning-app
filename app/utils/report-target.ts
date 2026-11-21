import type { ReportTargetType } from '#shared/contracts/dictionary-api';

/**
 * One reportable item offered by the "Report a problem" dialog; `key` is
 * unique within the dialog. `quote` is shown after the label in its own
 * language (a Polish form, or a translation), so it can carry `lang`.
 */
export type ReportTarget = Readonly<{
  key: string;
  type: ReportTargetType;
  id: string;
  label: string;
  quote?: Readonly<{ text: string; lang: string }>;
}>;
