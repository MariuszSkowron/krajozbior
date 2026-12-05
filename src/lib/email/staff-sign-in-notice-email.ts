import {
  APP_NAME,
  DATA_CONTROLLER_LINE,
  FOOTER_NAME,
  PRIVACY_POLICY_PATH,
  escapeHtml,
  type RenderedEmail,
} from "./sign-in-code-email";

export type StaffSignInNoticeInput = Readonly<{
  /** The moment of the sign-in; shown in the Warsaw time zone. */
  at: Date;
  /** Public address of the site (footer, as plain text). */
  siteUrl: string;
}>;

const WARSAW_DATE = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "Europe/Warsaw",
  day: "numeric",
  month: "long",
  year: "numeric",
});
const WARSAW_CLOCK = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "Europe/Warsaw",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** "5 grudnia 2026, 14:32" in Europe/Warsaw. */
export function formatWarsawMoment(at: Date): string {
  return `${WARSAW_DATE.format(at)}, ${WARSAW_CLOCK.format(at)}`;
}

// What to do when the sign-in was not the administrator's own: the deploy script with -Admin
// sets a new password, and the new password also ends every open session of the account.
const WHAT_TO_DO =
  "To nie Ty? Od razu ustaw nowe hasło: na swoim komputerze uruchom skrypt wdrożenia z opcją -Admin (wdroz.ps1 -Admin).";
const SESSIONS_ENDED = "Nowe hasło kończy też wszystkie otwarte sesje tego konta.";

// The message holds only the moment of the sign-in and the fixed footer: no address of the
// device, no browser, no account details. The footer addresses are plain text, not links.
function render(subject: string, lines: readonly string[], siteUrl: string): RenderedEmail {
  const privacy = `Polityka prywatności: ${siteUrl.replace(/\/+$/, "")}${PRIVACY_POLICY_PATH}`;
  const text = [
    ...lines.flatMap((line) => [line, ""]),
    "--",
    FOOTER_NAME,
    siteUrl,
    DATA_CONTROLLER_LINE,
    privacy,
    "",
  ].join("\n");
  const html = `<!doctype html>
<html lang="pl">
<head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>
<body style="font-family: sans-serif; line-height: 1.5;">
${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("\n")}
<hr>
<p style="font-size: 13px;">${escapeHtml(FOOTER_NAME)}<br>
${escapeHtml(siteUrl)}<br>
${escapeHtml(DATA_CONTROLLER_LINE)}<br>
${escapeHtml(privacy)}</p>
</body>
</html>
`;

  return { subject, text, html };
}

export function renderStaffSignInNoticeEmail(input: StaffSignInNoticeInput): RenderedEmail {
  const moment = formatWarsawMoment(input.at);

  return render(
    `Zalogowano na konto administratora (${APP_NAME})`,
    [`Zalogowano na Twoje konto administratora: ${moment}.`, WHAT_TO_DO, SESSIONS_ENDED],
    input.siteUrl,
  );
}
