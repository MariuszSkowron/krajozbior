import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// P4b, PR B: the form "Zgłoś problem z miejscem" and "Moje zgłoszenia". Both are behind the switch
// FEATURE_PLACE_REPORTS (off: 404), a guest is sent to sign in and back, a member of the
// organization of the place gets the sentence about the editor, and the form says BEFORE sending
// what the curator will see (D-62 point 2).
const mocks = vi.hoisted(() => ({
  getActor: vi.fn(),
  redirect: vi.fn(),
  getApprovedOrganizations: vi.fn(),
  getProfile: vi.fn(),
  getPublishedPlace: vi.fn(),
  listMyReports: vi.fn(),
}));

vi.mock("@/app/request-actor", () => ({
  getRequestActor: mocks.getActor,
  logReadFailure: () => undefined,
  loginHref: (path: string) => `/login?returnTo=${encodeURIComponent(path)}`,
}));
vi.mock("@/app/request-profile", () => ({ getRequestProfile: mocks.getProfile }));
vi.mock("@/app/request-organizations", () => ({
  getApprovedOrganizations: mocks.getApprovedOrganizations,
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    mocks.redirect(url);
    throw new Error("NEXT_REDIRECT");
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  useRouter: () => ({ refresh: () => undefined }),
}));
vi.mock("@/features/catalog/application/public-catalog", () => ({
  getPublishedPlace: mocks.getPublishedPlace,
}));
vi.mock("@/features/catalog/infrastructure/catalog-deps", () => ({ getCatalogDeps: () => ({}) }));
vi.mock("@/features/reports/application/explorer-reports", () => ({
  listMyReports: mocks.listMyReports,
}));
vi.mock("@/features/reports/infrastructure/reports-deps", () => ({ getReportsDeps: () => ({}) }));

const { default: ReportPlacePage } = await import("@/app/places/[placeId]/report/page");
const { default: MyReportsPage } = await import("@/app/my/reports/page");

const id = "11111111-1111-4111-8111-111111111111";
const placeId = "22222222-2222-4222-8222-222222222222";
const place = {
  id: placeId,
  name: "Most Tczewski",
  organization: { name: "Gmina Tczew", slug: "gmina-tczew" },
  address: "Tczew, ul. Mostowa 1",
  collections: [
    {
      id: "33333333-3333-4333-8333-333333333333",
      slug: "mosty-nad-wisla",
      title: "Mosty nad Wisłą",
    },
    { id: "44444444-4444-4444-8444-444444444444", slug: "pomorze", title: "Pomorze" },
  ],
};
const named = {
  status: "ok",
  value: { firstName: "Anna", familyInitial: "K", region: null, visibility: "private" },
};
const params = Promise.resolve({ placeId });
const searchParams = Promise.resolve({});

beforeEach(() => {
  vi.stubEnv("FEATURE_PLACE_REPORTS", "true");
  mocks.getActor.mockReset().mockResolvedValue({ id, role: "user" });
  mocks.redirect.mockReset();
  mocks.getApprovedOrganizations.mockReset().mockResolvedValue([]);
  mocks.getProfile.mockReset().mockResolvedValue(named);
  mocks.getPublishedPlace.mockReset().mockResolvedValue({ status: "ok", value: place });
  mocks.listMyReports.mockReset().mockResolvedValue({ status: "ok", items: [] });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the form of a report of a problem with a place", () => {
  it("is a 404 while the switch is off, before the session or the place is read", async () => {
    vi.stubEnv("FEATURE_PLACE_REPORTS", "false");

    await expect(ReportPlacePage({ params, searchParams })).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.getActor).not.toHaveBeenCalled();
    expect(mocks.getPublishedPlace).not.toHaveBeenCalled();
  });

  it("sends a guest to sign in and back to the form", async () => {
    mocks.getActor.mockResolvedValue(null);

    await expect(ReportPlacePage({ params, searchParams })).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.redirect).toHaveBeenCalledWith(
      `/login?returnTo=${encodeURIComponent(`/places/${placeId}/report`)}`,
    );
  });

  it("keeps the collection the place was opened from, on the way to sign in and back", async () => {
    const fromSecond = Promise.resolve({ kolekcja: "pomorze" });
    const html = renderToStaticMarkup(await ReportPlacePage({ params, searchParams: fromSecond }));

    // the link above the form and "Anuluj"
    expect(html.split(`href="/places/${placeId}?kolekcja=pomorze"`)).toHaveLength(3);
    expect(html).toContain("Kolekcja: Pomorze");

    mocks.getActor.mockResolvedValue(null);
    await expect(ReportPlacePage({ params, searchParams: fromSecond })).rejects.toThrow(
      "NEXT_REDIRECT",
    );
    expect(mocks.redirect).toHaveBeenCalledWith(
      `/login?returnTo=${encodeURIComponent(`/places/${placeId}/report?kolekcja=pomorze`)}`,
    );
  });

  it("ignores a collection that is not one of the place", async () => {
    const html = renderToStaticMarkup(
      await ReportPlacePage({ params, searchParams: Promise.resolve({ kolekcja: "tatry" }) }),
    );

    expect(html.split(`href="/places/${placeId}"`)).toHaveLength(3);
    expect(html).not.toContain("tatry");
    expect(html).toContain("Kolekcja: Mosty nad Wisłą");
  });

  it("is a 404 for a place that is not public", async () => {
    mocks.getPublishedPlace.mockResolvedValue({ status: "not_found" });

    await expect(ReportPlacePage({ params, searchParams })).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("fails loudly (the error page) when the place cannot be read", async () => {
    mocks.getPublishedPlace.mockRejectedValue(new Error("db down"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(ReportPlacePage({ params, searchParams })).rejects.toThrow(
      "Public place read failed",
    );
  });

  it("shows the kinds of problem and says before the button what the curator sees", async () => {
    const html = renderToStaticMarkup(await ReportPlacePage({ params, searchParams }));

    expect(html).toContain('<h1 id="report-title">Zgłoś problem z miejscem</h1>');
    // the place stands in a card beside (on a phone: above) the form
    expect(html).toMatch(
      /<aside[^>]*aria-label="Miejsce"[^>]*>.*Most Tczewski.*Tczew, ul\. Mostowa 1.*Kolekcja: Mosty nad Wisłą/,
    );
    expect(html).toContain("Opisz, co się nie zgadza");
    expect(html).toContain(">Anuluj</a>");
    expect(html).toContain("Rodzaj problemu");
    for (const label of [
      "Miejsce nie istnieje",
      "Niedostępne lub zamknięte",
      "Miejsce na terenie prywatnym lub niebezpiecznym",
      "Złe położenie na mapie",
      "Błąd w opisie, adresie lub dostępie",
      "Inne",
    ]) {
      expect(html, label).toContain(label);
    }
    expect(html).toContain("Kurator zobaczy Twój podpis „Anna K.”, ale nie adres e-mail.");
    // the sentence stands above the send button
    expect(html.indexOf("Kurator zobaczy Twój podpis")).toBeLessThan(
      html.indexOf("Wyślij zgłoszenie"),
    );
  });

  it("names the signature „Odkrywca” and points to the settings when the profile has no name", async () => {
    mocks.getProfile.mockResolvedValue({
      status: "ok",
      value: { firstName: null, familyInitial: null, region: null, visibility: "private" },
    });

    const html = renderToStaticMarkup(await ReportPlacePage({ params, searchParams }));

    expect(html).toContain("Kurator zobaczy podpis „Odkrywca”, ale nie adres e-mail.");
  });

  it("keeps the form without a name in the sentence when the profile cannot be read", async () => {
    for (const read of [
      () => mocks.getProfile.mockResolvedValue({ status: "unauthenticated" }),
      () => mocks.getProfile.mockRejectedValue(new Error("db down")),
    ]) {
      read();

      const html = renderToStaticMarkup(await ReportPlacePage({ params, searchParams }));

      expect(html).toContain("Kurator zobaczy Twój podpis z ustawień, ale nie adres e-mail.");
      expect(html).not.toContain("„Odkrywca”");
      expect(html).toContain("Wyślij zgłoszenie");
    }
  });

  it("tells a member of the organization of the place to use the editor, and shows no form", async () => {
    mocks.getApprovedOrganizations.mockResolvedValue([
      { id: "org", name: "Gmina Tczew", slug: "gmina-tczew" },
    ]);

    const html = renderToStaticMarkup(await ReportPlacePage({ params, searchParams }));

    expect(html).toContain("Prowadzisz to miejsce — popraw je w edytorze.");
    expect(html).toContain(`/curator/collections/${place.collections[0]!.id}/places/${placeId}`);
    expect(html).not.toContain("Wyślij zgłoszenie");
  });

  it("keeps the form for a member of another organization", async () => {
    mocks.getApprovedOrganizations.mockResolvedValue([
      { id: "org", name: "Inna", slug: "inna-gmina" },
    ]);

    expect(renderToStaticMarkup(await ReportPlacePage({ params, searchParams }))).toContain(
      "Wyślij zgłoszenie",
    );
  });
});

describe("'Moje zgłoszenia'", () => {
  const report = {
    id: "44444444-4444-4444-8444-444444444444",
    category: "closed",
    message: "",
    status: "open",
    rejectReason: null,
    decisionNote: null,
    createdAt: new Date("2026-11-20T10:00:00Z"),
    decidedAt: null,
    placeId,
    placeName: "Most Tczewski",
    placeDeleted: false,
    organizationName: "Gmina Tczew",
  };

  it("is a 404 while the switch is off, before the session is read", async () => {
    vi.stubEnv("FEATURE_PLACE_REPORTS", "false");

    await expect(MyReportsPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.getActor).not.toHaveBeenCalled();
    expect(mocks.listMyReports).not.toHaveBeenCalled();
  });

  it("sends a guest to sign in", async () => {
    mocks.getActor.mockResolvedValue(null);

    await expect(MyReportsPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.redirect).toHaveBeenCalledWith("/login?returnTo=%2Fmy%2Freports");
    expect(mocks.listMyReports).not.toHaveBeenCalled();
  });

  it("sends the person to sign in when the use case says unauthenticated", async () => {
    mocks.listMyReports.mockResolvedValue({ status: "unauthenticated" });

    await expect(MyReportsPage()).rejects.toThrow("NEXT_REDIRECT");
  });

  it("fails loudly when the reports cannot be read", async () => {
    mocks.listMyReports.mockRejectedValue(new Error("db down"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(MyReportsPage()).rejects.toThrow("My reports read failed");
  });

  it("says what to do when there is nothing yet", async () => {
    const html = renderToStaticMarkup(await MyReportsPage());

    expect(html).toContain("Nie masz jeszcze zgłoszeń.");
    expect(html).toContain("Problem zgłosisz na stronie miejsca.");
    // a way on: to the collections
    expect(html).toContain('href="/"');
    expect(html).toContain("Zobacz kolekcje");
  });

  it("shows the text of the report under the kind, and a way back to the profile", async () => {
    mocks.listMyReports.mockResolvedValue({
      status: "ok",
      items: [
        { ...report, message: "Brama zamknięta,\nna tablicy inne godziny." },
        { ...report, id: "e", status: "accepted", message: "" },
      ],
    });

    const html = renderToStaticMarkup(await MyReportsPage());

    expect(html).toContain("Brama zamknięta,\nna tablicy inne godziny.");
    // an empty text (cleared after a decision) leaves no empty paragraph
    expect(html).not.toMatch(/<p[^>]*><\/p>/);
    expect(html).toContain('href="/my"');
    expect(html).toContain("← Profil");
  });

  it("leaves out the line of the organization when its name is not visible", async () => {
    mocks.listMyReports.mockResolvedValue({
      status: "ok",
      items: [{ ...report, organizationName: "" }],
    });

    const html = renderToStaticMarkup(await MyReportsPage());

    expect(html).toContain("Czeka na kuratora");
    expect(html).not.toContain("Kurator:");
  });

  it("shows a waiting, an accepted and a rejected report with the reason, the note and the way to disagree", async () => {
    mocks.listMyReports.mockResolvedValue({
      status: "ok",
      items: [
        report,
        { ...report, id: "a", status: "accepted", category: "missing" },
        {
          ...report,
          id: "b",
          status: "rejected",
          category: "other",
          rejectReason: "not_accurate",
          decisionNote: "Sprawdziliśmy na miejscu.",
          placeId: null,
          placeDeleted: true,
        },
      ],
    });

    const html = renderToStaticMarkup(await MyReportsPage());

    expect(html).toContain("Czeka na kuratora");
    expect(html).toContain("Przyjęte — dziękujemy");
    expect(html).toContain("Odrzucone");
    expect(html).toContain("Powód: Nie zgadza się ze stanem na miejscu");
    expect(html).toContain("Notatka kuratora: Sprawdziliśmy na miejscu.");
    expect(html).toContain("Kurator: Gmina Tczew");
    expect(html).toContain("Most Tczewski (miejsce usunięte)");
    expect(html).toContain("Nie zgadzasz się?");
    expect(html).toContain("mailto:reklamacje@krajozbior.pl");
    // exactly one "Nie zgadzasz się?": only the rejected one has it
    expect(html.match(/Nie zgadzasz się\?/g)).toHaveLength(1);
    // no name of a curator, no id of one
    expect(html).not.toContain("decided");
  });
});
