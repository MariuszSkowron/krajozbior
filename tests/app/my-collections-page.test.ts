import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  saved: vi.fn(),
  own: vi.fn(),
  cards: vi.fn(),
  logReadFailure: vi.fn(),
}));

vi.mock("@/features/cards/application/cards", () => ({ listMyCards: mocks.cards }));
vi.mock("@/features/cards/infrastructure/cards-deps", () => ({ getCardsDeps: () => ({}) }));

vi.mock("@/app/request-actor", () => ({
  logReadFailure: mocks.logReadFailure,
  getRequestActor: mocks.actor,
  loginHref: (path: string) => `/login?returnTo=${encodeURIComponent(path)}`,
}));
vi.mock("@/features/album/application/saved-collections", () => ({
  listMyCollectionsWithProgress: mocks.saved,
}));
vi.mock("@/features/album/infrastructure/album-deps", () => ({ getAlbumDeps: () => ({}) }));
vi.mock("@/features/own-collections/application/own-collections", () => ({
  listOwnCollections: mocks.own,
}));
vi.mock("@/features/own-collections/infrastructure/own-collections-deps", () => ({
  getOwnCollectionsDeps: () => ({}),
}));

const page = await import("@/app/my/collections/page");
const loading = await import("@/app/my/collections/loading");

const summary = (slug: string, visited: number, total: number) => ({
  id: slug,
  slug,
  title: `Kolekcja ${slug}`,
  region: "pomorskie",
  progress: { kind: "progress", visited, total },
});

async function render(stan?: string) {
  return renderToStaticMarkup(
    await page.default({ searchParams: Promise.resolve(stan === undefined ? {} : { stan }) }),
  );
}

beforeEach(() => {
  mocks.actor.mockReset().mockResolvedValue({ id: "u1", role: "user" });
  mocks.own.mockReset().mockResolvedValue({ status: "ok", value: [] });
  mocks.logReadFailure.mockReset();
  mocks.cards
    .mockReset()
    .mockResolvedValue({ status: "ok", value: { cards: [], truncated: false } });
  mocks.saved.mockReset().mockResolvedValue({
    status: "ok",
    value: [summary("a", 0, 3), summary("b", 1, 3), summary("c", 3, 3)],
  });
});

describe("Moje kolekcje", () => {
  it("filters by the state with plain links (no form, no 'Pokaż' button, no 'nowe w okolicy')", async () => {
    const markup = await render();

    expect(markup).not.toContain("Zapisane kolekcje i Twój postęp w nich.");
    expect(markup).not.toContain("<form");
    expect(markup).not.toContain("Pokaż</button>");
    expect(markup).not.toContain("w okolicy");
    expect(markup).toContain('href="/my/collections"');
    expect(markup).toContain('href="/my/collections?stan=w-trakcie"');
    expect(markup).toContain('href="/my/collections?stan=nierozpoczete"');
    expect(markup).toContain('href="/my/collections?stan=ukonczone"');
    expect(markup).toMatch(/aria-current="page"[^>]*>Wszystkie <span[^>]*>\(3\)/);
    expect(markup).toMatch(/>W trakcie <span[^>]*>\(1\)/);
    expect(markup.match(/href="\/collections\//g)).toHaveLength(3);
  });

  it("shows only the matching collections and marks the chosen state", async () => {
    const markup = await render("w-trakcie");

    expect(markup).toMatch(/aria-current="page"[^>]*>W trakcie <span/);
    expect(markup).toContain("Zapisane kolekcje (1 z 3)");
    expect(markup.match(/href="\/collections\//g)).toHaveLength(1);
    expect(markup).toContain('href="/collections/b"');
  });

  it("explains an empty state in plain words", async () => {
    mocks.saved.mockResolvedValue({ status: "ok", value: [summary("a", 0, 3)] });

    const markup = await render("ukonczone");

    expect(markup).toContain("Pierwszy komplet jeszcze przed Tobą.");
    expect(markup).not.toContain("Nie ma zapisanych kolekcji ze stanem „Ukończone”.");
    expect(markup).toContain('href="/my/collections">Pokaż wszystkie</a>');
  });

  it("does not break the empty-state message after a one-letter word", async () => {
    mocks.saved.mockResolvedValue({ status: "ok", value: [summary("a", 0, 3)] });

    const markup = await render("w-trakcie");

    expect(markup).toContain("Nie masz kolekcji w trakcie.");
    expect(markup).not.toContain("ze stanem „W trakcie”.");
  });

  it("uses the wide content width of the home page, also while loading", async () => {
    const markup = await render();

    expect(markup).toMatch(/^<div class="content-width-wide /);
    expect(renderToStaticMarkup(loading.default())).toMatch(/^<div class="content-width-wide /);
  });

  it("says 'Zobacz kolekcje' when nothing is saved", async () => {
    mocks.saved.mockResolvedValue({ status: "ok", value: [] });

    const markup = await render();

    expect(markup).toContain("Zobacz kolekcje");
    expect(markup).not.toContain("Przejdź do katalogu");
  });

  it("leads 'Zobacz kolekcje' from an empty list to the search, not to the top of Start", async () => {
    mocks.saved.mockResolvedValue({ status: "ok", value: [] });

    const markup = await render();

    expect(markup).toMatch(/href="\/search"[^>]*>Zobacz kolekcje</);
  });

  it("puts saved collections above own ones and keeps 'Prywatna' inside the card", async () => {
    mocks.own.mockResolvedValue({
      status: "ok",
      value: [
        {
          id: "o1",
          title: "Weekend",
          region: "pomorskie",
          visited: 0,
          total: 2,
        },
      ],
    });

    const markup = await render();
    const card = /<a[^>]*href="\/my\/collections\/own\/o1"[\s\S]*?<\/a>/.exec(markup)?.[0] ?? "";

    expect(markup.indexOf("Zapisane kolekcje")).toBeGreaterThan(-1);
    expect(markup.indexOf("Zapisane kolekcje")).toBeLessThan(markup.indexOf("Własne kolekcje"));
    expect(card).toContain("Prywatna");
  });

  describe("the section of legendary cards (E6-5)", () => {
    const card = (id: string, over: Record<string, unknown> = {}) => ({
      id,
      eventName: `Wydarzenie ${id}`,
      collectionTitle: "Wieże",
      placeName: `Miejsce ${id}`,
      category: "culture_night",
      grantedAt: new Date("2026-12-06T20:40:00Z"),
      openedAt: new Date("2026-12-06T21:00:00Z"),
      placeId: null,
      cover: null,
      ...over,
    });
    const answer = (...cards: ReturnType<typeof card>[]) => ({
      status: "ok",
      value: { cards, truncated: false },
    });

    it("has no section without cards", async () => {
      const markup = await render();

      expect(markup).not.toContain("Karty legendarne");
      expect(markup).not.toContain("my-legendary-cards");
    });

    it("shows opened cards with the date, and counts the sealed ones with a link to the stash", async () => {
      mocks.cards.mockResolvedValue(answer(card("a"), card("b", { openedAt: null })));

      const markup = await render();

      expect(markup).toContain("Karty legendarne (2)");
      expect(markup).toContain("Wydarzenie a");
      expect(markup).toContain("06.12.2026, 21:40");
      // The sealed card is not drawn as a card: a line with its number and the way to the stash.
      expect(markup).not.toContain("Wydarzenie b");
      expect(markup).toContain("Do odsłonięcia: 1");
      expect(markup).toMatch(/href="\/my\/stash">Odsłoń w skrytce<\/a>/);
      // It stays between the saved and the own collections.
      expect(markup.indexOf("Zapisane kolekcje")).toBeLessThan(markup.indexOf("Karty legendarne"));
      expect(markup.indexOf("Karty legendarne")).toBeLessThan(markup.indexOf("Własne kolekcje"));
    });

    it("shows the section also when nothing is saved, and no row when every card is sealed", async () => {
      mocks.saved.mockResolvedValue({ status: "ok", value: [] });
      mocks.cards.mockResolvedValue(answer(card("a", { openedAt: null })));

      const markup = await render();

      expect(markup).toContain("Karty legendarne (1)");
      expect(markup).not.toContain('data-testid="shelf-card"');
      expect(markup).toContain("Do odsłonięcia: 1");
    });

    it("shows no number taken from a truncated list (the profile has the full count)", async () => {
      mocks.cards.mockResolvedValue({
        status: "ok",
        value: { cards: [card("a"), card("b", { openedAt: null })], truncated: true },
      });

      const markup = await render();

      expect(markup).toMatch(/<h2 id="karty-legendarne">Karty legendarne<\/h2>/);
      expect(markup).not.toContain("Karty legendarne (");
      expect(markup).not.toContain("Do odsłonięcia: ");
      expect(markup).toMatch(/href="\/my\/stash">Odsłoń w skrytce<\/a>/);
    });

    it("leaves the section out when the read fails or says unauthenticated, the page stays", async () => {
      mocks.cards.mockRejectedValue(new Error("db down"));

      const failed = await render();

      expect(failed).not.toContain("Karty legendarne");
      expect(failed).toContain("Zapisane kolekcje");
      expect(mocks.logReadFailure).toHaveBeenCalledWith(
        "My collections cards read",
        expect.any(Error),
      );

      mocks.cards.mockResolvedValue({ status: "unauthenticated" });
      expect(await render()).not.toContain("Karty legendarne");
    });
  });

  it("shows a skeleton while loading, with the status text for screen readers only", () => {
    const markup = renderToStaticMarkup(loading.default());

    expect(markup).toContain('role="status"');
    expect(markup).toContain("Wczytuję Twoje kolekcje…");
    expect(markup.match(/aria-hidden="true"/g)?.length).toBeGreaterThanOrEqual(3);
  });
});
