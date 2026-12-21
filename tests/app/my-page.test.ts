import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// E9-1 and E9-2: the profile screen. A guest is sent to /login; a signed-in user
// sees the name, region and visibility of the profile, the role, links to
// existing screens only (no dead entries, D-22 point 7) and a native logout form.
const mocks = vi.hoisted(() => ({
  getActor: vi.fn(),
  getEmail: vi.fn(),
  getCreatedAt: vi.fn(),
  redirect: vi.fn(),
  getMyProfile: vi.fn(),
  getMyStats: vi.fn(),
  getApprovedOrganizations: vi.fn(),
  countCards: vi.fn(),
}));

vi.mock("@/features/cards/application/cards", () => ({ countMyCards: mocks.countCards }));
vi.mock("@/features/cards/infrastructure/cards-deps", () => ({ getCardsDeps: () => ({}) }));

vi.mock("@/app/request-organizations", () => ({
  getApprovedOrganizations: mocks.getApprovedOrganizations,
}));

vi.mock("@/app/request-actor", () => ({
  getRequestActor: mocks.getActor,
  getRequestEmail: mocks.getEmail,
  getRequestAccountCreatedAt: mocks.getCreatedAt,
  loginHref: (path: string) => `/login?returnTo=${encodeURIComponent(path)}`,
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    mocks.redirect(url);
    throw new Error("NEXT_REDIRECT");
  },
}));
vi.mock("@/features/profile/infrastructure/profile-deps", () => ({
  getProfileDeps: () => ({}),
  getProfileStatsDeps: () => ({}),
}));
vi.mock("@/features/profile/application/profile", () => ({ getMyProfile: mocks.getMyProfile }));
vi.mock("@/features/profile/application/stats", () => ({ getMyStats: mocks.getMyStats }));

const { default: MyPage } = await import("@/app/my/page");

const id = "11111111-1111-4111-8111-111111111111";
const empty = { firstName: null, familyInitial: null, region: null, visibility: "private" };

beforeEach(() => {
  mocks.getActor.mockReset().mockResolvedValue({ id, role: "user" });
  mocks.redirect.mockReset();
  mocks.getEmail.mockReset().mockResolvedValue("anna@example.test");
  mocks.getCreatedAt.mockReset().mockResolvedValue(new Date("2026-11-20T10:00:00.000Z"));
  mocks.getApprovedOrganizations.mockReset().mockResolvedValue([]);
  mocks.countCards.mockReset().mockResolvedValue({ status: "ok", value: { total: 0, sealed: 0 } });
  mocks.getMyProfile.mockReset().mockResolvedValue({ status: "ok", value: empty });
  mocks.getMyStats
    .mockReset()
    .mockResolvedValue({ status: "ok", value: { visitedPlaces: 0, regions: 0, kmInTransit: 0 } });
});

describe("profile page", () => {
  it("sends a guest to the login page and back to /my", async () => {
    mocks.getActor.mockResolvedValue(null);

    await expect(MyPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.redirect).toHaveBeenCalledWith("/login?returnTo=%2Fmy");
    expect(mocks.getMyProfile).not.toHaveBeenCalled();
  });

  it("says an existing account was signed in only for the exact mark", async () => {
    const withMark = renderToStaticMarkup(
      await MyPage({ searchParams: Promise.resolve({ wejscie: "istnieje" }) }),
    );
    const other = renderToStaticMarkup(
      await MyPage({ searchParams: Promise.resolve({ wejscie: "x" }) }),
    );

    expect(withMark).toContain("Masz już konto z tym adresem — zalogowaliśmy Cię.");
    expect(other).not.toContain("Masz już konto");
  });

  it("shows the vault with one welcome card and the day the account was created", async () => {
    const html = renderToStaticMarkup(await MyPage());

    expect(html).toMatch(/<h2[^>]*>Skrytka<\/h2>/);
    expect(html).toMatch(/<h3[^>]*>Witaj w Krajozbiorze<\/h3>/);
    expect(html).toContain("Powitalna");
    expect(html).toContain("20.11.2026");
    expect((html.match(/<article/g) ?? []).length).toBe(1);
    // The welcome card never says "legendarna" (the number of legendary cards is a tile above it).
    const vault = html.slice(html.indexOf('data-testid="profile-vault"'), html.indexOf("<nav"));

    expect(vault).not.toContain("egendarn");
    // Skrytka to nocny baner: widoczny przycisk z napisem, a nakładka na kartę jest poza
    // klawiaturą i czytnikiem (tabIndex -1, aria-hidden) i nie ma własnego napisu.
    const button = html.match(/<a [^>]*data-testid="vault-link"[^>]*>(.*?)<\/a>/);

    expect(button?.[0]).toContain('href="/witaj?dalej=%2Fmy"');
    expect(button?.[0]).not.toContain("tabindex");
    expect(button?.[1]).toBe("Obejrzyj kartę powitalną: Witaj w Krajozbiorze");
    const overlay = html.match(/<a [^>]*data-testid="vault-overlay"[^>]*>(.*?)<\/a>/);

    expect(overlay).not.toBeNull();
    expect(overlay?.[0]).toContain('tabindex="-1"');
    expect(overlay?.[0]).toContain('aria-hidden="true"');
    expect(overlay?.[1]).toBe("");
    expect(html).toMatch(/<section[^>]*class="theme-dark [^"]*"[^>]*data-testid="profile-vault"/);
  });

  it("puts the identity and the numbers into one account panel, the vault outside it", async () => {
    const html = renderToStaticMarkup(await MyPage());
    const panel = html.match(/<div class="[^"]*accountPanel[^"]*">/);

    expect(panel).not.toBeNull();
    const start = html.indexOf(panel?.[0] ?? "");
    const stats = html.indexOf('data-testid="profile-stats"');
    const vault = html.indexOf('data-testid="profile-vault"');

    expect(html.indexOf('data-testid="profile-name"')).toBeGreaterThan(start);
    expect(stats).toBeGreaterThan(start);
    expect(vault).toBeGreaterThan(stats);
    expect(html.indexOf("<h1")).toBeLessThan(start);
  });

  it("leaves the vault out when the creation date cannot be read, the rest stays", async () => {
    mocks.getCreatedAt.mockResolvedValue(null);

    const html = renderToStaticMarkup(await MyPage());

    expect(html).not.toContain("Skrytka");
    expect(html).toMatch(/<h1[^>]*>Profil<\/h1>/);
  });

  it("shows the number of legendary cards among the numbers, also zero (E6-5, E6-Q17)", async () => {
    const zero = renderToStaticMarkup(await MyPage());

    expect(zero).toMatch(/<dt>Karty legendarne<\/dt><dd[^>]*data-testid="stat-cards">0<\/dd>/);

    mocks.countCards.mockResolvedValue({ status: "ok", value: { total: 3, sealed: 0 } });

    // From one card on the number leads to Moje kolekcje (Q2); the name says what it counts.
    const linked = renderToStaticMarkup(await MyPage());
    const cell = /<dd[^>]*data-testid="stat-cards">(<a [^>]*>3<\/a>)<\/dd>/.exec(linked)?.[1] ?? "";

    expect(cell).toContain('href="/my/collections#karty-legendarne"');
    expect(cell).toContain('aria-label="Karty legendarne: 3"');
    // Zero is no link: there is nowhere to go.
    expect(zero).not.toContain("karty-legendarne");
  });

  it("says in the vault how many cards wait to be revealed and leads to the stash, only when some do (T-09)", async () => {
    mocks.countCards.mockResolvedValue({ status: "ok", value: { total: 3, sealed: 2 } });

    const html = renderToStaticMarkup(await MyPage());
    const vault = html.slice(html.indexOf('data-testid="profile-vault"'), html.indexOf("<nav"));

    const link = /<a [^>]*data-testid="vault-sealed"[^>]*>Do odsłonięcia: 2<\/a>/.exec(vault)?.[0];

    expect(link).toContain('href="/my/stash"');
    // The number is the main button of the panel, in a block of its own below the welcome card
    // and its button (K5-02), which is secondary (outline).
    expect(link).toContain("button--primary");
    expect(vault).toContain('data-testid="vault-link"');
    expect(vault.indexOf('data-testid="vault-link"')).toBeLessThan(
      vault.indexOf('data-testid="vault-sealed"'),
    );
    expect(/<a [^>]*data-testid="vault-link"[^>]*>/.exec(vault)?.[0]).toContain("button--outline");
    // Nothing stands between the welcome card, its button and the end of their group.
    const group = vault.slice(
      vault.indexOf("vaultCard"),
      vault.indexOf('data-testid="vault-cards"'),
    );

    expect(group).toContain('data-testid="vault-link"');
    expect(group).not.toContain('data-testid="vault-sealed"');
    expect(
      vault.slice(vault.indexOf('data-testid="vault-cards"')).indexOf('data-testid="vault-sealed"'),
    ).toBeGreaterThan(0);
    // Two of three wait: the one opened card has its link below the button of the waiting ones.
    expect(vault).toContain("Zobacz karty legendarne (1)");

    // All opened, no cards, an unreadable count: no link.
    for (const counted of [
      { status: "ok", value: { total: 3, sealed: 0 } },
      { status: "ok", value: { total: 0, sealed: 0 } },
      { status: "unauthenticated" },
    ]) {
      mocks.countCards.mockResolvedValue(counted);

      expect(renderToStaticMarkup(await MyPage())).not.toContain("vault-sealed");
    }

    mocks.countCards.mockRejectedValue(new Error("db down"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(renderToStaticMarkup(await MyPage())).not.toContain("vault-sealed");
  });

  it("leads from the vault to the opened cards, with their number, only when some are opened (T-27, PW-3)", async () => {
    mocks.countCards.mockResolvedValue({ status: "ok", value: { total: 2, sealed: 1 } });

    const both = renderToStaticMarkup(await MyPage());
    const vault = both.slice(both.indexOf('data-testid="profile-vault"'), both.indexOf("<nav"));
    const opened =
      /<a [^>]*data-testid="vault-opened"[^>]*>Zobacz karty legendarne \(1\)<\/a>/.exec(vault)?.[0];

    expect(opened).toContain('href="/my/collections#karty-legendarne"');
    expect(opened).toContain("button--outline");
    expect(vault).toContain("Do odsłonięcia: 1");
    expect(vault.indexOf("vault-sealed")).toBeLessThan(vault.indexOf("vault-opened"));

    // Only opened cards: the link without the number of waiting ones.
    mocks.countCards.mockResolvedValue({ status: "ok", value: { total: 3, sealed: 0 } });

    const onlyOpened = renderToStaticMarkup(await MyPage());

    expect(onlyOpened).toContain("Zobacz karty legendarne (3)");
    expect(onlyOpened).not.toContain("vault-sealed");

    // No cards and an unreadable count: no block at all, and no line above the welcome card.
    for (const counted of [
      { status: "ok", value: { total: 0, sealed: 0 } },
      { status: "unauthenticated" },
    ]) {
      mocks.countCards.mockResolvedValue(counted);

      const html = renderToStaticMarkup(await MyPage());

      expect(html).not.toContain("vault-cards");
      expect(html).not.toContain("vault-opened");
    }
  });

  it("leaves only the cards tile out when the count cannot be read, and logs the class only", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    mocks.countCards.mockRejectedValue(new Error("db down"));

    const html = renderToStaticMarkup(await MyPage());

    expect(html).not.toContain("Karty legendarne");
    expect(html).toContain('data-testid="stat-places"');
    expect(spy).toHaveBeenCalledWith("Profile legendary cards failed:", "Error");
    expect(JSON.stringify(spy.mock.calls)).not.toContain("db down");

    mocks.countCards.mockReset().mockResolvedValue({ status: "unauthenticated" });
    expect(renderToStaticMarkup(await MyPage())).not.toContain("Karty legendarne");
  });

  it("shows an explorer no role at all", async () => {
    const html = renderToStaticMarkup(await MyPage());

    expect(html).toMatch(/<h1[^>]*>Profil<\/h1>/);
    expect(html).not.toContain("Twoja rola");
    expect(html).not.toContain("Użytkownik");
    expect(html).not.toContain("Administrator");
    expect(html).not.toContain("profile-curator");
  });

  it("invites an explorer to become a curator by e-mail, marked as in preparation, without a button (D-66)", async () => {
    const html = renderToStaticMarkup(await MyPage());

    expect(html).toMatch(/<a href="mailto:partnerzy@krajozbior\.pl"[^>]*>/);
    expect(html).toMatch(/id="tile-curator-title"[^>]*>Zostań kuratorem<\/span>/);
    expect(html).toMatch(/id="tile-curator-badge"[^>]*>W przygotowaniu<\/span>/);
    expect(html).toContain("partnerzy@krajozbior.pl");
    expect(html).not.toMatch(/<button[^>]*>[^<]*kurator/i);
  });

  it("does not invite a curator or an administrator to become one", async () => {
    mocks.getApprovedOrganizations.mockResolvedValue([{ id: "o1", name: "Gmina" }]);
    expect(renderToStaticMarkup(await MyPage())).not.toContain("tile-curator-title");

    mocks.getApprovedOrganizations.mockResolvedValue([]);
    mocks.getActor.mockResolvedValue({ id, role: "admin" });
    expect(renderToStaticMarkup(await MyPage())).not.toContain("tile-curator-title");
  });

  it("says Administrator to an administrator, without a sentence about a panel", async () => {
    mocks.getActor.mockResolvedValue({ id, role: "admin" });

    const html = renderToStaticMarkup(await MyPage());

    expect(html).toMatch(/data-testid="profile-admin"[^>]*><strong>Administrator<\/strong>/);
    expect(html).not.toContain("w przygotowaniu");
    expect(html).not.toContain("Twoja rola");
  });

  it("describes a curator with the organization, the link to the panel with the phone note", async () => {
    mocks.getApprovedOrganizations.mockResolvedValue([{ id: "o1", name: "Gmina Wilcza" }]);

    const html = renderToStaticMarkup(await MyPage());

    expect(html).toContain("Kurator · Gmina Wilcza");
    expect(html).toMatch(
      /href="\/curator">Przejdź do panelu kuratora<span class="[^"]*"> \(na komputerze\)<\/span><\/a>/,
    );
    expect(html).not.toContain("Tu są Twoje wizyty i liczby jako odkrywcy.");
  });

  it("lists every approved organization of a curator", async () => {
    mocks.getApprovedOrganizations.mockResolvedValue([
      { id: "o1", name: "Gmina" },
      { id: "o2", name: "Muzeum" },
    ]);

    const html = renderToStaticMarkup(await MyPage());

    expect(html).toContain("Kurator · Gmina");
    expect(html).toContain("Kurator · Muzeum");
  });

  it("keeps the profile when the organizations cannot be read, and logs the class only", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.getApprovedOrganizations.mockRejectedValue(new Error("db down"));

    const html = renderToStaticMarkup(await MyPage());

    expect(html).not.toContain("Kurator ·");
    expect(html).toContain("Wyloguj");
    expect(spy).toHaveBeenCalledWith("Profile organizations failed:", "Error");
    expect(JSON.stringify(spy.mock.calls)).not.toContain("db down");
    spy.mockRestore();
  });

  it("says Odkrywca, the letter O and that only the owner sees the profile", async () => {
    const html = renderToStaticMarkup(await MyPage());

    expect(html).toContain(">Odkrywca<");
    expect(html).toMatch(/aria-hidden="true">O<\/span>/);
    expect(html).toContain("Tylko Ty widzisz swój profil.");
    expect(html).not.toContain("Profil niewidoczny");
    expect(html).not.toContain("Profil widoczny");
  });

  it("shows the e-mail of the account under the name (UX-10), and leaves it out without one", async () => {
    const html = renderToStaticMarkup(await MyPage());

    expect(html).toMatch(/data-testid="profile-email"[^>]*>anna@example\.test</);

    mocks.getEmail.mockResolvedValue(null);

    expect(renderToStaticMarkup(await MyPage())).not.toContain("profile-email");
  });

  it("calls a nameless curator or administrator Odkrywca too, as the settings promise", async () => {
    mocks.getApprovedOrganizations.mockResolvedValue([{ id: "o1", name: "Gmina Wilcza" }]);
    const curator = renderToStaticMarkup(await MyPage());

    mocks.getApprovedOrganizations.mockResolvedValue([]);
    mocks.getActor.mockResolvedValue({ id, role: "admin" });
    const admin = renderToStaticMarkup(await MyPage());

    for (const html of [curator, admin]) {
      expect(html).not.toContain("Bez imienia");
      expect(html).toMatch(/data-testid="profile-name"[^>]*>Odkrywca</);
    }
  });

  it('shows "Anna K." and the region, and says the profile is seen by the owner only', async () => {
    mocks.getMyProfile.mockResolvedValue({
      status: "ok",
      value: { firstName: "Anna", familyInitial: "K", region: "pomorskie", visibility: "public" },
    });

    const html = renderToStaticMarkup(await MyPage());

    expect(html).toContain(">Anna K.<");
    expect(html).toMatch(/aria-hidden="true">A<\/span>/);
    expect(html).toContain("Pomorskie");
    expect(html).toContain("Tylko Ty widzisz swój profil.");
    expect(html).not.toContain("Profil widoczny");
  });

  it("does not render when the profile cannot be read", async () => {
    mocks.getMyProfile.mockResolvedValue({ status: "unauthenticated" });

    await expect(MyPage()).rejects.toThrow("Profile could not be read");
  });

  it("shows the numbers as a definition list a screen reader can read, with the km caption", async () => {
    mocks.getMyStats.mockResolvedValue({
      status: "ok",
      value: { visitedPlaces: 12, regions: 3, kmInTransit: 148.26 },
    });

    const html = renderToStaticMarkup(await MyPage());

    expect(html).toMatch(/<dl[^>]*data-testid="profile-stats"/);
    expect(html).toMatch(/<dt>Odkryte miejsca<\/dt><dd[^>]*>12<\/dd>/);
    expect(html).toMatch(/<dt>Odkryte regiony<\/dt><dd[^>]*>3<\/dd>/);
    expect(html).toMatch(/<dt>Km w trasie<\/dt><dd[^>]*>148,3<\/dd>/);
    // The tile of legendary cards (E6-5) shows the count from its own read.
    expect(html).toMatch(/<dt>Karty legendarne<\/dt><dd[^>]*>0<\/dd>/);
    expect(html).not.toContain("stat-km-note");
    expect(html).not.toContain("vault-sealed");
  });

  it("explains a zero of km: only visits on the spot of one day make a leg", async () => {
    mocks.getMyStats.mockResolvedValue({
      status: "ok",
      value: { visitedPlaces: 2, regions: 1, kmInTransit: 0 },
    });

    const html = renderToStaticMarkup(await MyPage());

    expect(html).toContain("Liczymy w linii prostej między miejscami odwiedzonymi jednego dnia.");
  });

  it.each([
    ["the database fails", () => mocks.getMyStats.mockRejectedValue(new Error("db down"))],
    [
      "the outcome is not ok",
      () => mocks.getMyStats.mockResolvedValue({ status: "unauthenticated" }),
    ],
  ])("keeps the profile working and says so in the tiles when %s", async (_name, arrange) => {
    arrange();

    const html = renderToStaticMarkup(await MyPage());

    expect(html).toContain('data-testid="profile-stats-error"');
    expect(html).toContain("Nie udało się wczytać Twoich liczb. Odśwież stronę za chwilę.");
    expect(html).not.toContain('data-testid="profile-stats"');
    // The rest of the profile stays: links and logout.
    expect(html).toContain("/my/settings");
    expect(html).toContain("Wyloguj");
  });

  it("logs a database failure by context and error class only", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.getMyStats.mockRejectedValue(new Error("db down"));

    await MyPage();

    expect(spy).toHaveBeenCalledWith("Profile statistics failed:", "Error");
    expect(JSON.stringify(spy.mock.calls)).not.toContain("db down");
    spy.mockRestore();
  });

  it("links only to existing screens", async () => {
    const html = renderToStaticMarkup(await MyPage());
    const hrefs = [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((match) => match[1]);

    // "Ustawienia" arrived with its screen (E9-5); "Napisz do nas" is a mailto link (E9-6a).
    // The main menu has "Moje kolekcje" and "Chcę zobaczyć", so the profile does not repeat them.
    // The invitation to become a curator (D-66) is a mailto link to the partners' address.
    // The welcome card in the vault opens the reveal scene again and returns to the profile.
    // The vault lists the address twice: the overlay on the card (mouse only) and the button.
    expect(hrefs).toEqual([
      "/witaj?dalej=%2Fmy",
      "/witaj?dalej=%2Fmy",
      "/my/settings",
      "mailto:kontakt@krajozbior.pl",
      "mailto:partnerzy@krajozbior.pl",
    ]);
    expect(html).not.toContain("Moje kolekcje");
    expect(html).not.toContain("Chcę zobaczyć");
    expect(html).toContain("Ustawienia");
    expect(html).toContain("Napisz do nas");
  });

  it("ends the session with a native form post to the logout route", async () => {
    const html = renderToStaticMarkup(await MyPage());

    expect(html).toMatch(
      /<form action="\/api\/auth\/logout" method="post"><button [^>]*type="submit">Wyloguj<\/button><\/form>/,
    );
  });

  // P4b, PR B: "Moje zgłoszenia" is a way in only while reports of a problem are switched on.
  it("has no 'Moje zgłoszenia' while the switch is off, and the entry while it is on", async () => {
    vi.stubEnv("FEATURE_PLACE_REPORTS", "false");

    const off = renderToStaticMarkup(await MyPage());

    expect(off).not.toContain("Moje zgłoszenia");

    vi.stubEnv("FEATURE_PLACE_REPORTS", "true");

    const on = renderToStaticMarkup(await MyPage());
    const hrefs = [...on.matchAll(/<a [^>]*href="([^"]+)"/g)].map((match) => match[1]);

    expect(hrefs).toEqual([
      "/witaj?dalej=%2Fmy",
      "/witaj?dalej=%2Fmy",
      "/my/reports",
      "/my/settings",
      "mailto:kontakt@krajozbior.pl",
      "mailto:partnerzy@krajozbior.pl",
    ]);
    expect(on).toContain("Moje zgłoszenia");
    vi.unstubAllEnvs();
  });
});
