import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// E6-5 (spec E6, 5.4, 6; D-E6-13): the legendary cards of the explorer on the page of a
// collection. The page is public, the cards are private (class PRIV), so these tests pin where the
// read stands: only in the explorer branch of `loadAlbum`, never for a guest and never in
// `generateMetadata`; and that a failed read leaves the page without the section.
const mocks = vi.hoisted(() => ({
  collection: vi.fn(),
  actor: vi.fn(),
  kinds: vi.fn(),
  progress: vi.fn(),
  cardsOfCollection: vi.fn(),
  logReadFailure: vi.fn(),
}));

vi.mock("@/features/events/infrastructure/events-read-deps", () => ({
  getEventsReadDeps: () => ({}),
}));
vi.mock("@/features/events/application/public-events", () => ({
  listCollectionEvents: async () => [],
}));
vi.mock("@/features/catalog/application/public-catalog", () => ({
  getPublishedCollection: mocks.collection,
  listRelatedCollections: async () => [],
}));
vi.mock("@/features/catalog/infrastructure/catalog-deps", () => ({ getCatalogDeps: () => ({}) }));
vi.mock("@/app/request-actor", () => ({
  logReadFailure: mocks.logReadFailure,
  getRequestActor: mocks.actor,
  loginHref: (path: string) => `/login?returnTo=${encodeURIComponent(path)}`,
  signupHref: (path: string) => `/login/zaloz-konto?returnTo=${encodeURIComponent(path)}`,
}));
vi.mock("@/features/visits/application/mark-past-visits", () => ({
  listMyVisitKindsOfCollection: mocks.kinds,
}));
vi.mock("@/features/album/application/saved-collections", () => ({
  getCollectionProgress: mocks.progress,
}));
vi.mock("@/features/album/infrastructure/album-deps", () => ({ getAlbumDeps: () => ({}) }));
vi.mock("@/features/visits/infrastructure/visit-deps", () => ({ getVisitDeps: () => ({}) }));
vi.mock("@/features/cards/application/cards", () => ({
  listMyCardsOfCollection: mocks.cardsOfCollection,
}));
vi.mock("@/features/cards/infrastructure/cards-deps", () => ({ getCardsDeps: () => ({}) }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: () => undefined }),
}));

const collectionPage = await import("@/app/collections/[slug]/page");

const placeId = "22222222-2222-4222-8222-222222222222";
const SECRET_EVENT = "Noc Tajnych Wież";

const collection = {
  id: "c1",
  slug: "kolekcja-a1b2c3",
  title: "Wieże",
  summary: "Krótki opis",
  region: "pomorskie",
  extraRegions: [] as string[],
  kind: "theme",
  organization: { name: "Gmina A", slug: "gmina-a" },
  places: [
    {
      id: placeId,
      name: "Most",
      address: "Tczew",
      position: 1,
      latitude: 54.09,
      longitude: 18.79,
      thumb: null,
    },
  ],
  placeCount: 1,
  contentUpdatedAt: new Date("2026-11-18T10:00:00Z"),
  cover: null,
};

const card = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  eventName: `${SECRET_EVENT} ${id}`,
  collectionTitle: "Wieże",
  placeName: "Most",
  category: "culture_night",
  grantedAt: new Date("2026-12-06T20:40:00Z"),
  openedAt: new Date("2026-12-06T21:00:00Z"),
  placeId,
  cover: null,
  ...over,
});

// Each case uses its own address: the page reads through React's per-request cache.
let counter = 0;
const next = () => `adres-${(counter += 1)}`;

const render = async (stan?: string) =>
  renderToStaticMarkup(
    await collectionPage.default({
      params: Promise.resolve({ slug: next() }),
      searchParams: Promise.resolve(stan === undefined ? {} : { stan }),
    }),
  );

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.collection.mockReset().mockResolvedValue({ status: "ok", value: collection });
  mocks.actor.mockReset().mockResolvedValue({ id: "u1", role: "user" });
  mocks.kinds.mockReset().mockResolvedValue({ status: "ok", value: [] });
  mocks.progress.mockReset().mockResolvedValue({
    status: "ok",
    value: { saved: true, progress: { visited: 0, total: 1 } },
  });
  mocks.cardsOfCollection.mockReset().mockResolvedValue({ status: "ok", value: [] });
  mocks.logReadFailure.mockReset();
});

describe("the cards of the explorer on the page of a collection", () => {
  it("shows the section under the intro and before the places: opened as a card, sealed as a veil with a link to the stash", async () => {
    mocks.cardsOfCollection.mockResolvedValue({
      status: "ok",
      value: [card("a"), card("b", { openedAt: null })],
    });

    const html = await render();

    expect(html).toMatch(/<h2 id="twoje-karty">Twoje karty z tej kolekcji<\/h2>/);
    expect(html.indexOf("Twoje karty z tej kolekcji")).toBeLessThan(
      html.indexOf("Miejsca w kolekcji"),
    );
    // The opened card is the card component, always night, with the date.
    expect(html).toContain(`${SECRET_EVENT} a`);
    expect(html).toContain("06.12.2026, 21:40");
    expect(html).toMatch(/class="theme-dark [^"]*"/);
    // The sealed one is a veil: the name of the event and the way to the stash, no reveal here.
    expect(html).toContain('data-testid="shelf-card-sealed"');
    expect(html).toContain(`${SECRET_EVENT} b`);
    // The veil of a card leads to the stash on that very card (R26).
    expect(html).toMatch(/href="\/my\/stash\?karta=[0-9a-z-]+"[^>]*>Odsłoń w skrytce<\/a>/);
    // Nothing in the section can reveal a card or write the opening (no button, no `…/open`).
    const section = html.slice(
      html.indexOf('data-testid="collection-cards"'),
      html.indexOf("Miejsca w kolekcji"),
    );

    expect(section).not.toContain("/open");
    expect(section).not.toContain("<button");
    expect(mocks.cardsOfCollection).toHaveBeenCalledWith(
      { id: "u1", role: "user" },
      "c1",
      expect.anything(),
    );
  });

  it("has no section when the explorer has no card of this collection", async () => {
    const html = await render();

    expect(html).not.toContain("Twoje karty z tej kolekcji");
    expect(html).not.toContain("collection-cards");
    expect(html).toContain("Miejsca w kolekcji");
  });

  it("leaves the section out when the read fails, the progress and the places stay, the class is logged", async () => {
    mocks.cardsOfCollection.mockRejectedValue(new Error("db down"));

    const html = await render();

    expect(html).not.toContain("Twoje karty z tej kolekcji");
    expect(html).toContain("Miejsca w kolekcji");
    expect(html).toContain("Twój postęp w kolekcji");
    expect(mocks.logReadFailure).toHaveBeenCalledWith("Collection cards read", expect.any(Error));
  });

  it("leaves the section out when the use case does not say ok", async () => {
    mocks.cardsOfCollection.mockResolvedValue({ status: "unauthenticated" });

    expect(await render()).not.toContain("Twoje karty z tej kolekcji");
  });

  it("never reads the cards for a guest and shows no trace of a card", async () => {
    mocks.actor.mockResolvedValue(null);
    mocks.cardsOfCollection.mockResolvedValue({ status: "ok", value: [card("a")] });

    const html = await render();

    expect(mocks.cardsOfCollection).not.toHaveBeenCalled();
    expect(html).not.toContain("Twoje karty z tej kolekcji");
    expect(html).not.toContain(SECRET_EVENT);
    expect(html).not.toContain("collection-cards");
  });

  it("does not read the cards when the album of the explorer is not available", async () => {
    mocks.progress.mockResolvedValue({ status: "not_found" });

    const html = await render();

    expect(mocks.cardsOfCollection).not.toHaveBeenCalled();
    expect(html).not.toContain("Twoje karty z tej kolekcji");
  });

  it("does not read the cards in generateMetadata, and the metadata do not name the event of a card", async () => {
    mocks.cardsOfCollection.mockResolvedValue({ status: "ok", value: [card("a")] });

    const metadata = await collectionPage.generateMetadata({
      params: Promise.resolve({ slug: next() }),
    });

    expect(mocks.cardsOfCollection).not.toHaveBeenCalled();
    expect(mocks.actor).not.toHaveBeenCalled();
    expect(JSON.stringify(metadata)).not.toContain(SECRET_EVENT);
    expect(metadata.title).toBe("Wieże — Krajozbiór");
  });

  it("is rendered on every request (the proxy adds private, no-store)", () => {
    expect(collectionPage.dynamic).toBe("force-dynamic");
  });

  it("does not repeat the sealed status on the veil: the link names the event", async () => {
    mocks.cardsOfCollection.mockResolvedValue({
      status: "ok",
      value: [card("b", { openedAt: null })],
    });

    const html = await render();

    expect(html).not.toContain("Do odsłonięcia");
    expect(html).toContain(`aria-label="Odsłoń w skrytce: ${SECRET_EVENT} b"`);
  });
});

// The mark "Karta legendarna" on the tile of the place where the card was made (E6-S4, owner
// decision 2026-12-06): the same visibility as the section, a text and not only a colour.
describe("the mark on the tile of the place of a card", () => {
  const MARK = 'data-testid="place-legendary-mark"';

  it("marks the place of the card for its owner, with the words 'Karta legendarna'", async () => {
    mocks.cardsOfCollection.mockResolvedValue({ status: "ok", value: [card("a")] });

    const html = await render();
    const mark = /<span[^>]*data-testid="place-legendary-mark"[^>]*>([^<]*)<\/span>/.exec(html);

    expect(mark?.[1]).toBe("Karta legendarna");
    expect(html.match(/place-legendary-mark/g)).toHaveLength(1);
    // The mark is inside the tile of that place.
    const tile = html.slice(html.indexOf(MARK) - 600, html.indexOf(MARK) + 100);

    expect(tile).toContain("Most");
  });

  it("keeps the mark after the filter 'Odwiedzone'", async () => {
    mocks.kinds.mockResolvedValue({ status: "ok", value: [{ placeId, kind: "on_site" }] });
    mocks.cardsOfCollection.mockResolvedValue({ status: "ok", value: [card("a")] });

    expect(await render("odwiedzone")).toContain(MARK);
  });

  it("has no mark for a place without a card", async () => {
    mocks.cardsOfCollection.mockResolvedValue({
      status: "ok",
      value: [card("a", { placeId: "99999999-9999-4999-8999-999999999999" })],
    });

    expect(await render()).not.toContain(MARK);
  });

  it("has no mark when the card has no public place (placeId null)", async () => {
    mocks.cardsOfCollection.mockResolvedValue({
      status: "ok",
      value: [card("a", { placeId: null })],
    });

    expect(await render()).not.toContain(MARK);
  });

  it("has no mark when the read of the cards fails, or the explorer has no card", async () => {
    mocks.cardsOfCollection.mockRejectedValue(new Error("db down"));
    expect(await render()).not.toContain(MARK);

    mocks.cardsOfCollection.mockResolvedValue({ status: "ok", value: [] });
    expect(await render()).not.toContain(MARK);
  });

  it("has no mark for a guest", async () => {
    mocks.actor.mockResolvedValue(null);
    mocks.cardsOfCollection.mockResolvedValue({ status: "ok", value: [card("a")] });

    const html = await render();

    expect(html).not.toContain(MARK);
    expect(html).not.toContain("Karta legendarna");
  });
});
