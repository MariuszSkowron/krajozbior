import { polishPlural } from "@/features/catalog/domain/place-count";

// The daily e-mail to the team about new reports of a problem with a place: the rules that do not
// depend on the database or on the mail provider. The day, the hour and the end state of a
// digest are decided by the database, so nothing here reads a clock.

/**
 * The most messages of this kind per day (counted from the recipients of the day's digests). It
 * leaves room in the shared daily limit of the mail provider for the sign-in codes. The value
 * lives in the code only.
 */
export const REPORT_DIGEST_DAILY_MAX = 40;

/** "1 nowe zgłoszenie", "2 nowe zgłoszenia", "5 nowych zgłoszeń". */
export function formatNewReports(count: number): string {
  return `${count} ${polishPlural(count, "nowe zgłoszenie", "nowe zgłoszenia", "nowych zgłoszeń")}`;
}
