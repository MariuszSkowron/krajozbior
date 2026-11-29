import { formatNewReports } from "@/features/reports/domain/digest";

import {
  DATA_CONTROLLER_LINE,
  FOOTER_NAME,
  PRIVACY_POLICY_PATH,
  escapeHtml,
  type RenderedEmail,
} from "./sign-in-code-email";

export type ReportDigestEmailInput = Readonly<{
  organizationId: string;
  /** Public name of the organization (shown as a plain line, never taken from a report). */
  organizationName: string;
  newCount: number;
  openCount: number;
  /** Public address of the site (as plain text). */
  siteUrl: string;
}>;

const singleLine = (value: string) => value.replace(/[\r\n]+/g, " ");

// The message holds only numbers, the name of the organization and a link to the panel: no text
// of a report, no category, no place, no label or address of anybody. The link is plain text
// (no <a>, no images), so the provider cannot rewrite it into a tracking redirect.
export function renderReportDigestEmail(input: ReportDigestEmailInput): RenderedEmail {
  const { organizationId, newCount, openCount } = input;
  const organization = singleLine(input.organizationName);
  const base = input.siteUrl.replace(/\/+$/, "");
  const link = `${base}/curator/reports?organization=${encodeURIComponent(organizationId)}`;
  const subject = `${formatNewReports(newCount)} od odkrywców: ${organization}`;
  const summary = `Nowe: ${newCount}. Czeka razem: ${openCount}.`;
  const check = `Sprawdź w panelu: ${link}`;
  const reason = `Dostajesz tę wiadomość, bo jesteś w zespole ${organization}. Możesz ją wyłączyć na tej samej stronie.`;
  const privacy = `Polityka prywatności: ${base}${PRIVACY_POLICY_PATH}`;

  const text = [
    summary,
    "",
    check,
    "",
    "--",
    reason,
    FOOTER_NAME,
    input.siteUrl,
    DATA_CONTROLLER_LINE,
    privacy,
    "",
  ].join("\n");

  const html = `<!doctype html>
<html lang="pl">
<head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>
<body style="font-family: sans-serif; line-height: 1.5;">
<p>${escapeHtml(summary)}</p>
<p>${escapeHtml(check)}</p>
<hr>
<p style="font-size: 13px;">${escapeHtml(reason)}</p>
<p style="font-size: 13px;">${escapeHtml(FOOTER_NAME)}<br>
${escapeHtml(input.siteUrl)}<br>
${escapeHtml(DATA_CONTROLLER_LINE)}<br>
${escapeHtml(privacy)}</p>
</body>
</html>
`;

  return { subject, text, html };
}
