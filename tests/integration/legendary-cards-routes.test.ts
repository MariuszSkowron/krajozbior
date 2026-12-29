import { randomUUID } from "node:crypto";

import { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { CardsDeps } from "@/features/cards/application/cards-types";
import { postgresCardsRepository } from "@/features/cards/infrastructure/postgres-cards-repository";
import { createOrmConfig } from "@/lib/db/config";
import { runInGuestContext, runInUserContext } from "@/lib/db/user-context";
import { cardFixtures } from "../support/card-fixtures";
import { createScratchDatabase, type ScratchDatabase } from "../support/database-harness";

// E6-4: GET /api/me/cards and POST /api/me/cards/[id]/open through the real routes, the real use
// cases and the real database (docs/data-isolation.md, class PRIV; spec E6, 5.4, 6). Only the
// session and the limiter come from the test. Who may call the routes, what they answer and what
// stays in the database. The refusal at the level of the table is in legendary-cards-access.test.ts.
const state = vi.hoisted(() => ({
  session: null as { id: string; role: "user" | "admin" } | null,
  allow: true,
  app: null as unknown as import("@mikro-orm/postgresql").MikroORM,
  termsAccepted: true,
}));

vi.mock("@/features/terms/infrastructure/terms-deps", () => ({
  getTermsDeps: () => ({
    withUserContext: (_actor: unknown, work: (tx: never) => Promise<unknown>) => work({} as never),
    repository: {
      hasAccepted: async () => state.termsAccepted,
      hasAnyAcceptance: async () => true,
      accept: async () => {},
    },
  }),
}));
vi.mock("@/features/identity/infrastructure", () => ({
  getIdentityProvider: () => ({ getActor: async () => state.session }),
  getActionRateLimiter: () => ({
    reserve: async () =>
      state.allow ? { allowed: true } : { allowed: false, retryAfterSeconds: 7 },
  }),
}));
vi.mock("@/features/cards/infrastructure/cards-deps", () => ({
  getCardsDeps: (): CardsDeps => ({
    withUserContext: (actor, work) => runInUserContext(state.app.em, actor, work),
    withGuestContext: (work) => runInGuestContext(state.app.em, work),
    limiter: {
      reserve: async () =>
        state.allow ? { allowed: true } : { allowed: false, retryAfterSeconds: 7 },
    },
    repository: postgresCardsRepository,
  }),
}));

let db: ScratchDatabase;
let app: MikroORM; // one connection: a context that leaks would be seen at once

const f = cardFixtures({ db: () => db });
const { admin$ } = f;

const explorerA = f.newUser("route-cards-a");
const explorerB = f.newUser("route-cards-b");
const admin = f.newUser("route-cards-admin");
const a = { ...explorerA, role: "user" as const };
const b = { ...explorerB, role: "user" as const };
const adminActor = { ...admin, role: "admin" as const };

let listRoute: typeof import("@/app/api/me/cards/route");
let openRoute: typeof import("@/app/api/me/cards/[id]/open/route");
let org = "";
let placeId = "";
let cardOfA = "";

const get = (headers: Record<string, string> = {}) =>
  listRoute.GET(
    new Request("http://localhost/api/me/cards", { headers: { host: "localhost", ...headers } }),
  );

const open = (id: string, headers: Record<string, string> = {}) =>
  openRoute.POST(
    new Request(`http://localhost/api/me/cards/${id}/open`, {
      method: "POST",
      headers: { host: "localhost", ...headers },
    }),
    { params: Promise.resolve({ id }) },
  );

const openedAt = async (id: string) =>
  (
    await admin$<{ opened_at: Date | null }>(
      `select opened_at from public.legendary_cards where id = $1`,
      [id],
    )
  )[0]!.opened_at;

describe("/api/me/cards", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_legendary_routes");
    await db.migrate();
    await f.insertUsers([explorerA, explorerB, admin]);
    org = await f.newOrganization("Gmina Skrytki");

    const seeded = await f.seedCollection(org, [{ name: "Muzeum Skrytki" }], {
      title: "Kolekcja skrytki",
    });

    placeId = seeded.placeIds[0]!;
    await f.runningEvent(seeded.collectionId, org, { name: "Noc Skrytki" });
    cardOfA = (await f.visit(explorerA, placeId)).cards!.granted[0]!.card_id;
    await admin$(
      `insert into public.place_photos
         (organization_id, place_id, position, file_state, storage_key, width, height, alt_text,
          source_kind, title, author_text, source_url, license_code, license_url, license_label,
          rights_statement, commons_file)
       values ($1, $2, 1, 'ready', $3, 1280, 853, 'Opis', 'commons_import', 'Tytuł', 'Autor',
               'https://commons.wikimedia.org/wiki/File:X.jpg', 'cc-by-sa-4.0',
               'https://creativecommons.org/licenses/by-sa/4.0/', 'CC BY-SA 4.0',
               'commons-import/1', 'Plik 1.jpg')`,
      [org, placeId, randomUUID()],
    );
    app = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
    state.app = app;
    listRoute = await import("@/app/api/me/cards/route");
    openRoute = await import("@/app/api/me/cards/[id]/open/route");
  }, 60_000);

  beforeEach(() => {
    state.session = null;
    state.allow = true;
    state.termsAccepted = true;
    state.app = app;
  });

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  it("denies a guest with 401 and never cached, for the list and for opening a card", async () => {
    for (const response of [await get(), await open(cardOfA), await open("not-a-uuid")]) {
      expect(response.status).toBe(401);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
    expect(await openedAt(cardOfA)).toBeNull();
  });

  it("denies a foreign origin with 403 before anything else, also for a guest", async () => {
    state.session = a;
    expect((await open(cardOfA, { origin: "http://evil.example" })).status).toBe(403);
    state.session = null;
    expect((await open(cardOfA, { origin: "http://evil.example" })).status).toBe(403);
    expect(await openedAt(cardOfA)).toBeNull();
  });

  it("denies opening to an account that has not accepted the current terms", async () => {
    state.session = a;
    state.termsAccepted = false;

    const response = await open(cardOfA);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "terms_required" });
    expect(await openedAt(cardOfA)).toBeNull();
  });

  it("lists only the cards of the signed-in explorer, with the public place and its photo", async () => {
    state.session = a;

    const response = await get();
    const body = (await response.json()) as {
      truncated: boolean;
      cards: Record<string, unknown>[];
    };

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(body.truncated).toBe(false);
    expect(body.cards).toHaveLength(1);
    expect(body.cards[0]).toMatchObject({
      id: cardOfA,
      eventName: "Noc Skrytki",
      placeName: "Muzeum Skrytki",
      category: "culture_night",
      openedAt: null,
      placeId,
      cover: { width: 1280, height: 853, authorText: "Autor" },
    });
    // Nobody's identity and no internal key leaves the route.
    expect(Object.keys(body.cards[0]!).sort()).toEqual([
      "category",
      "collectionTitle",
      "cover",
      "eventName",
      "grantedAt",
      "id",
      "openedAt",
      "placeId",
      "placeName",
    ]);
  });

  it("shows another explorer an empty stash, and the administrator too (no role inherits a card)", async () => {
    for (const session of [b, adminActor]) {
      state.session = session;

      const response = await get();

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ cards: [], truncated: false });
    }
  });

  it("answers 404 to another explorer and to the administrator, and changes nothing", async () => {
    for (const session of [b, adminActor]) {
      state.session = session;

      const response = await open(cardOfA);

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "not_found" });
    }
    expect(await openedAt(cardOfA)).toBeNull();
  });

  it("answers 404 for a card that does not exist exactly as for one of somebody else", async () => {
    state.session = b;

    const missing = await open(randomUUID());
    const foreign = await open(cardOfA);

    expect(missing.status).toBe(foreign.status);
    expect(await missing.json()).toEqual(await foreign.json());
    expect((await open("not-a-uuid")).status).toBe(404);
  });

  it("opens the own card once and keeps the first moment on a repeat", async () => {
    state.session = a;

    const first = await open(cardOfA);

    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ opened: true });

    const moment = await openedAt(cardOfA);

    expect(moment).not.toBeNull();
    expect((await open(cardOfA)).status).toBe(200);
    expect(await openedAt(cardOfA)).toEqual(moment);

    const body = (await (await get()).json()) as { cards: { openedAt: string | null }[] };

    expect(body.cards[0]!.openedAt).toBe(moment!.toISOString());
  });

  it("answers 429 with Retry-After when the limit of opening is used up, and opens nothing", async () => {
    const [{ id }] = await admin$<{ id: string }>(
      `insert into public.legendary_cards
         (user_id, event_name, collection_title, place_name, card_category, event_starts_at,
          event_ends_at, granted_at)
       values ($1, 'Inne wydarzenie', 'Kolekcja', 'Miejsce', 'krajozbior',
               now() - interval '3 hours', now() - interval '1 hour', now() - interval '2 hours')
       returning id`,
      [explorerA.id],
    );

    state.session = a;
    state.allow = false;

    const response = await open(id);

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("7");
    expect(await openedAt(id)).toBeNull();
  });

  it("keeps the card of a place that is no longer public, without the link and the photo", async () => {
    const hidden = await f.seedCollection(org, [{ name: "Miejsce ukryte" }], { published: false });
    const [{ id }] = await admin$<{ id: string }>(
      `insert into public.legendary_cards
         (user_id, place_id, event_name, collection_title, place_name, card_category,
          event_starts_at, event_ends_at, granted_at)
       values ($1, $2, 'Wydarzenie szkicu', 'Kolekcja', 'Miejsce ukryte', 'krajozbior',
               now() - interval '5 hours', now() - interval '4 hours', now() - interval '4 hours')
       returning id`,
      [explorerA.id, hidden.placeIds[0]],
    );

    state.session = a;

    const body = (await (await get()).json()) as {
      cards: { id: string; placeId: string | null; cover: unknown }[];
    };
    const card = body.cards.find((item) => item.id === id);

    expect(card).toMatchObject({ placeId: null, cover: null });
  });

  it("hands a failure of the database back as 503 without details", async () => {
    state.session = a;
    // An entity manager that cannot work: the use case throws and the route answers 503.
    state.app = { em: {} } as never;

    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      const response = await get();

      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "unavailable" });
    } finally {
      spy.mockRestore();
    }
  });

  it("does not leak the context: a request of B right after A's sees nothing of A on one connection", async () => {
    state.session = a;
    expect(((await (await get()).json()) as { cards: unknown[] }).cards.length).toBeGreaterThan(0);
    state.session = b;
    expect(((await (await get()).json()) as { cards: unknown[] }).cards).toEqual([]);
  });
});
