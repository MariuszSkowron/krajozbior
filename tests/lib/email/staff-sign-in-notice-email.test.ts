import { describe, expect, it } from "vitest";

import {
  formatWarsawMoment,
  renderStaffSignInNoticeEmail,
} from "@/lib/email/staff-sign-in-notice-email";

const siteUrl = "https://krajozbior.example";

describe("formatWarsawMoment", () => {
  it("shows the Warsaw time in winter and in summer", () => {
    expect(formatWarsawMoment(new Date("2026-12-05T13:32:00Z"))).toContain("14:32");
    expect(formatWarsawMoment(new Date("2026-07-05T12:32:00Z"))).toContain("14:32");
    expect(formatWarsawMoment(new Date("2026-12-05T13:32:00Z"))).toContain("grudnia 2026");
  });
});

describe("renderStaffSignInNoticeEmail", () => {
  const email = renderStaffSignInNoticeEmail({ at: new Date("2026-12-05T13:32:00Z"), siteUrl });

  it("says who signed in and when, and what to do otherwise, in both bodies", () => {
    expect(email.subject).toBe("Zalogowano na konto administratora (Krajozbiór)");
    expect(email.text).toContain(
      "Zalogowano na Twoje konto administratora: 5 grudnia 2026, 14:32.",
    );
    expect(email.text).toContain(
      "To nie Ty? Od razu ustaw nowe hasło: na swoim komputerze uruchom skrypt wdrożenia z opcją -Admin (wdroz.ps1 -Admin).",
    );
    expect(email.text).toContain("Nowe hasło kończy też wszystkie otwarte sesje tego konta.");
    expect(email.text).not.toContain("npm run auth:create-admin");
    expect(email.text).not.toContain("na serwerze");
    expect(email.html).toContain("5 grudnia 2026, 14:32");
    expect(email.html).toContain('lang="pl"');
  });

  it("carries no address of a device and no link", () => {
    expect(email.text).not.toMatch(/\bIP\b/);
    expect(email.html).not.toContain("<a ");
  });
});
