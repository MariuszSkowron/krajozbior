import { describe, expect, it } from "vitest";

import { renderReportDigestEmail } from "@/lib/email/report-digest-email";

const base = {
  organizationId: "22222222-2222-4222-8222-222222222222",
  organizationName: "Gmina Testowa",
  newCount: 3,
  openCount: 7,
  siteUrl: "https://krajozbior.example",
};

describe("renderReportDigestEmail", () => {
  it("puts the numbers, the organization and the link in the subject and the text", () => {
    const { subject, text, html } = renderReportDigestEmail(base);
    const link =
      "https://krajozbior.example/curator/reports?organization=22222222-2222-4222-8222-222222222222";

    expect(subject).toBe("3 nowe zgłoszenia od odkrywców: Gmina Testowa");
    expect(text).toContain("Nowe: 3. Czeka łącznie: 7.");
    expect(text).toContain(`Sprawdź w panelu: ${link}`);
    expect(text.split(link)).toHaveLength(2);
    expect(text).toContain(
      "Dostajesz tę wiadomość, bo jesteś w zespole Gmina Testowa. Możesz ją wyłączyć w panelu zgłoszeń.",
    );
    expect(text).toContain("Polityka prywatności: https://krajozbior.example/polityka-prywatnosci");
    expect(html).toContain("Nowe: 3. Czeka łącznie: 7.");
  });

  it("uses the singular and the plural forms in the subject", () => {
    expect(renderReportDigestEmail({ ...base, newCount: 1 }).subject).toMatch(
      /^1 nowe zgłoszenie od/,
    );
    expect(renderReportDigestEmail({ ...base, newCount: 5 }).subject).toMatch(
      /^5 nowych zgłoszeń od/,
    );
  });

  it("escapes the name in HTML and keeps it on one line in the subject", () => {
    const { subject, text, html } = renderReportDigestEmail({
      ...base,
      organizationName: "Gmina <b>&\nBcc: ktos@example.com",
    });

    expect(subject).not.toMatch(/[\r\n]/);
    expect(text.split("\n").some((line) => line.startsWith("Bcc:"))).toBe(false);
    expect(html).toContain("Gmina &lt;b&gt;&amp; Bcc: ktos@example.com");
    expect(html).not.toContain("<b>");
  });

  it("has no link tags, images or tracking", () => {
    const { html } = renderReportDigestEmail(base);

    expect(html).not.toMatch(/<a\s|<img|<script|<iframe/i);
  });

  it("holds nothing about a report or its author (it gets only numbers and the organization)", () => {
    // The function takes no field for the text of a report, a category, a place or an author, so
    // whatever the caller has at hand cannot get in; a marker put in the name is the only text.
    const message = renderReportDigestEmail({
      ...base,
      // The other fields are ignored even when a careless caller adds them.
      ...({ message: "SEKRET-TRESC", authorLabel: "Anna K.", email: "anna@example.com" } as object),
    });
    const all = `${message.subject}\n${message.text}\n${message.html}`;

    expect(all).not.toContain("SEKRET-TRESC");
    expect(all).not.toContain("Anna K.");
    expect(all).not.toContain("anna@example.com");
  });
});
