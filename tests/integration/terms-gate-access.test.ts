import { randomUUID } from "node:crypto";

import { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CURRENT_TERMS_VERSION } from "@/features/terms/domain/terms-version";
import { createOrmConfig } from "@/lib/db/config";
import { albumFixtures, newUser } from "../support/album-fixtures";
import { createScratchDatabase, type ScratchDatabase } from "../support/database-harness";

// Bramka regulaminu po stronie serwera (F-K3): zalogowane konto bez zaakceptowanego bieżącego
// regulaminu dostaje 403 `terms_required` na każdym zapisie (kolekcja, „Chcę zobaczyć”, zapis
// kolekcji, zgłoszenie, profil, wizyty, trasy kuratora), a w bazie nic się nie zmienia; konto
// z akceptacją zapisuje; wyjątki (akceptacja, odmowa) działają bez akceptacji. Sesja i baza
// pochodzą z testu, reszta to kod produkcyjny razem z prawdziwymi trasami.
const state = vi.hoisted(() => ({
  session: null as { id: string; role: "user" | "admin" } | null,
  app: null as unknown as import("@mikro-orm/postgresql").MikroORM,
}));

vi.mock("@/features/identity/infrastructure", () => ({
  getIdentityProvider: () => ({
    getActor: async () => state.session,
    signOut: async () => [],
  }),
  getActionRateLimiter: () => ({ reserve: async () => ({ allowed: true }) }),
  deleteNeverAcceptedAccount: async () => "deleted",
}));

// Zależności zapisów: prawdziwe repozytoria na bazie testu, kontekst użytkownika z `state.app`.
vi.mock("@/features/terms/infrastructure/terms-deps", async () => {
  const { runInUserContext } = await import("@/lib/db/user-context");
  const { postgresTermsRepository: repository } =
    await import("@/features/terms/infrastructure/postgres-terms-repository");

  return {
    getTermsDeps: () => ({
      withUserContext: (actor: { id: string }, work: never) =>
        runInUserContext(state.app.em, actor, work),
      repository,
    }),
  };
});
vi.mock("@/features/own-collections/infrastructure/own-collections-deps", async () => {
  const { runInUserContext } = await import("@/lib/db/user-context");
  const { postgresOwnCollectionsRepository: repository } =
    await import("@/features/own-collections/infrastructure/postgres-own-collections-repository");

  return {
    getOwnCollectionsDeps: () => ({
      withUserContext: (actor: { id: string }, work: never) =>
        runInUserContext(state.app.em, actor, work),
      limiter: { reserve: async () => ({ allowed: true }) },
      repository,
    }),
  };
});
vi.mock("@/features/want-to-see/infrastructure/want-to-see-deps", async () => {
  const { runInUserContext, runInGuestContext } = await import("@/lib/db/user-context");
  const { postgresWantToSeeRepository: repository } =
    await import("@/features/want-to-see/infrastructure/postgres-want-to-see-repository");

  return {
    getWantToSeeDeps: () => ({
      withUserContext: (actor: { id: string }, work: never) =>
        runInUserContext(state.app.em, actor, work),
      withGuestContext: (work: never) => runInGuestContext(state.app.em, work),
      limiter: { reserve: async () => ({ allowed: true }) },
      repository,
    }),
  };
});
vi.mock("@/features/album/infrastructure/album-deps", async () => {
  const { runInUserContext } = await import("@/lib/db/user-context");
  const { postgresAlbumRepository: repository } =
    await import("@/features/album/infrastructure/postgres-album-repository");

  return {
    getAlbumDeps: () => ({
      withUserContext: (actor: { id: string }, work: never) =>
        runInUserContext(state.app.em, actor, work),
      limiter: { reserve: async () => ({ allowed: true }) },
      repository,
    }),
  };
});
vi.mock("@/features/profile/infrastructure/profile-deps", async () => {
  const { runInUserContext } = await import("@/lib/db/user-context");
  const { postgresProfileRepository: repository } =
    await import("@/features/profile/infrastructure/postgres-profile-repository");

  return {
    getProfileDeps: () => ({
      withUserContext: (actor: { id: string }, work: never) =>
        runInUserContext(state.app.em, actor, work),
      limiter: { reserve: async () => ({ allowed: true }) },
      repository,
    }),
  };
});
vi.mock("@/features/visits/infrastructure/visit-deps", async () => {
  const { runInUserContext } = await import("@/lib/db/user-context");
  const { postgresVisitRepository: repository } =
    await import("@/features/visits/infrastructure/postgres-visit-repository");
  const { postgresAlbumRepository: album } =
    await import("@/features/album/infrastructure/postgres-album-repository");

  return {
    getVisitDeps: () => ({
      withUserContext: (actor: { id: string }, work: never) =>
        runInUserContext(state.app.em, actor, work),
      limiter: { reserve: async () => ({ allowed: true }) },
      repository,
      album,
    }),
  };
});
vi.mock("@/features/catalog/infrastructure/catalog-deps", async () => {
  const { runInUserContext, runInGuestContext } = await import("@/lib/db/user-context");
  const { postgresCatalogRepository: repository } =
    await import("@/features/catalog/infrastructure/postgres-catalog-repository");
  const { randomInt } = await import("node:crypto");

  return {
    getCatalogDeps: () => ({
      withUserContext: (actor: { id: string }, work: never) =>
        runInUserContext(state.app.em, actor, work),
      withGuestContext: (work: never) => runInGuestContext(state.app.em, work),
      limiter: { reserve: async () => ({ allowed: true }) },
      repository,
      random: (max: number) => randomInt(max),
    }),
  };
});
vi.mock("@/features/reports/infrastructure/reports-deps", async () => {
  const { runInUserContext } = await import("@/lib/db/user-context");
  const { postgresReportsRepository: repository } =
    await import("@/features/reports/infrastructure/postgres-reports-repository");

  return {
    getReportsDeps: () => ({
      withUserContext: (actor: { id: string }, work: never) =>
        runInUserContext(state.app.em, actor, work),
      limiter: { reserve: async () => ({ allowed: true }) },
      repository,
    }),
  };
});

let db: ScratchDatabase;
let app: MikroORM;

const plain = { ...newUser("tg-plain"), role: "user" as const };
const accepted = { ...newUser("tg-accepted"), role: "user" as const };
const curatorNo = { ...newUser("tg-curator-no"), role: "user" as const };
const curatorYes = { ...newUser("tg-curator-yes"), role: "user" as const };
const adminNo = { ...newUser("tg-admin-no"), role: "admin" as const };

const f = albumFixtures({ db: () => db, app: () => app });
const { admin$ } = f;

type Route = (
  request: Request,
  context: { params: Promise<Record<string, string>> },
) => Response | Promise<Response>;

let collectionId = "";
let placeId = "";
let otherPlaceId = "";
let organizationId = "";

const call = (
  handler: Route,
  method: string,
  path: string,
  body: unknown,
  params: Record<string, string> = {},
) =>
  Promise.resolve(
    handler(
      new Request(`http://localhost${path}`, {
        method,
        headers: { "content-type": "application/json", host: "localhost" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      { params: Promise.resolve(params) },
    ),
  );

// Kolumna właściciela wiersza: domyślnie `user_id`.
const ownerColumn: Record<string, string> = {
  user_collections: "owner_user_id",
  place_reports: "author_id",
};

const count = async (table: string, userId: string) =>
  Number(
    (
      await admin$<{ n: string }>(
        `select count(*) as n from public.${table} where ${ownerColumn[table] ?? "user_id"} = $1`,
        [userId],
      )
    )[0]!.n,
  );

// Po jednym zapisie na grupę. `table` to tabela, w której zapis zostawia wiersz konta.
type Write = {
  name: string;
  table: string;
  expectedStatuses: number[];
  send: () => Promise<Response>;
};

let routes: Record<string, Record<string, Route>> = {};

const writes: Write[] = [
  {
    name: "własna kolekcja (POST /api/me/own-collections)",
    table: "user_collections",
    expectedStatuses: [200],
    send: () =>
      call(routes.own!.POST!, "POST", "/api/me/own-collections", {
        title: "Wieże ciśnień",
        summary: "Moje ulubione",
        region: "pomorskie",
      }),
  },
  {
    name: "Chcę zobaczyć (PUT /api/me/want-to-see/[placeId])",
    table: "want_to_see_places",
    expectedStatuses: [200, 201, 204],
    send: () =>
      call(routes.wantToSee!.PUT!, "PUT", `/api/me/want-to-see/${otherPlaceId}`, undefined, {
        placeId: otherPlaceId,
      }),
  },
  {
    name: "zapis kolekcji (PUT /api/me/saved-collections/[collectionId])",
    table: "saved_collections",
    expectedStatuses: [200, 201, 204],
    send: () =>
      call(routes.saved!.PUT!, "PUT", `/api/me/saved-collections/${collectionId}`, undefined, {
        collectionId,
      }),
  },
  {
    name: "profil (PUT /api/me/profile)",
    table: "profiles",
    expectedStatuses: [200],
    send: () =>
      call(routes.profile!.PUT!, "PUT", "/api/me/profile", {
        firstName: "Ala",
        familyInitial: "K",
        region: "pomorskie",
        visibility: "private",
      }),
  },
  {
    name: "zgłoszenie problemu z miejscem (POST /api/places/[placeId]/reports)",
    table: "place_reports",
    expectedStatuses: [201],
    send: () =>
      call(
        routes.reports!.POST!,
        "POST",
        `/api/places/${placeId}/reports`,
        { category: "closed", message: "Brama jest zamknięta od tygodnia." },
        { placeId },
      ),
  },
  {
    name: "wizyta na miejscu (POST /api/places/[placeId]/visits)",
    table: "visits",
    expectedStatuses: [200, 201],
    send: () =>
      call(
        routes.visit!.POST!,
        "POST",
        `/api/places/${placeId}/visits`,
        { latitude: 54.0, longitude: 18.0, accuracy: 10, clientVisitId: randomUUID() },
        { placeId },
      ),
  },
  {
    name: "wizyta w przeszłości (POST /api/me/visits/past)",
    table: "visits",
    expectedStatuses: [200, 201],
    send: () =>
      call(routes.past!.POST!, "POST", "/api/me/visits/past", {
        placeIds: [otherPlaceId],
        date: { precision: "year", value: "2020" },
      }),
  },
];

describe("the terms gate on the server", () => {
  beforeAll(async () => {
    process.env.FEATURE_PLACE_REPORTS = "true";
    db = await createScratchDatabase("krajozbior_integration_terms_gate");
    await db.migrate();
    await f.insertUsers([plain, accepted, curatorNo, curatorYes, adminNo]);
    organizationId = await f.newOrganization("Gmina Bramka", "gmina-bramka", [
      curatorNo,
      curatorYes,
    ]);
    app = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
    state.app = app;

    // Akceptację konta zapisuje właściciel bazy: test nie przechodzi przez ekran.
    for (const user of [accepted, curatorYes]) {
      await admin$(`insert into public.terms_acceptance (user_id, terms_version) values ($1, $2)`, [
        user.id,
        CURRENT_TERMS_VERSION,
      ]);
    }

    const published = await f.publishedCollection(curatorYes, organizationId, 2);

    collectionId = published.collectionId;
    placeId = published.placeIds[0]!;
    otherPlaceId = published.placeIds[1]!;

    routes = {
      own: await import("@/app/api/me/own-collections/route"),
      wantToSee: await import("@/app/api/me/want-to-see/[placeId]/route"),
      saved: await import("@/app/api/me/saved-collections/[collectionId]/route"),
      profile: await import("@/app/api/me/profile/route"),
      reports: await import("@/app/api/places/[placeId]/reports/route"),
      visit: await import("@/app/api/places/[placeId]/visits/route"),
      past: await import("@/app/api/me/visits/past/route"),
      curatorCollections: await import("@/app/api/curator/collections/route"),
      curatorCollection: await import("@/app/api/curator/collections/[collectionId]/route"),
      termsAcceptance: await import("@/app/api/me/terms-acceptance/route"),
      termsDecline: await import("@/app/api/me/terms-decline/route"),
    } as unknown as typeof routes;
  }, 60_000);

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  beforeEach(() => {
    state.session = null;
  });

  describe("an account that has not accepted the current terms", () => {
    for (const write of writes) {
      it(`gets 403 terms_required and nothing is saved: ${write.name}`, async () => {
        state.session = plain;
        const before = await count(write.table, plain.id);
        const response = await write.send();

        expect(response.status).toBe(403);
        expect(await response.json()).toEqual({ error: "terms_required" });
        expect(await count(write.table, plain.id)).toBe(before);
      });
    }

    it("gets 403 terms_required on a curator route (a curator of an organization)", async () => {
      state.session = curatorNo;

      const response = await call(
        routes.curatorCollections!.POST!,
        "POST",
        "/api/curator/collections",
        { organizationId, title: "Szkic bez regulaminu" },
      );

      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "terms_required" });
      expect(
        Number(
          (
            await admin$<{ n: string }>(
              `select count(*) as n from public.collections where title = 'Szkic bez regulaminu'`,
            )
          )[0]!.n,
        ),
      ).toBe(0);
    });

    it("also covers a delete on a curator route and the administrator", async () => {
      state.session = adminNo;

      const response = await call(
        routes.curatorCollection!.DELETE!,
        "DELETE",
        `/api/curator/collections/${collectionId}`,
        undefined,
        { collectionId },
      );

      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "terms_required" });
    });

    it("is also turned away on a delete of its own data", async () => {
      state.session = plain;

      const response = await call(
        routes.wantToSee!.DELETE!,
        "DELETE",
        `/api/me/want-to-see/${otherPlaceId}`,
        undefined,
        { placeId: otherPlaceId },
      );

      expect(response.status).toBe(403);
    });

    it("can still accept the terms and decline them", async () => {
      state.session = plain;

      const accept = await call(routes.termsAcceptance!.POST!, "POST", "/api/me/terms-acceptance", {
        accepted: true,
      });

      expect(accept.status).toBe(200);
      expect(await count("terms_acceptance", plain.id)).toBe(1);

      // Po akceptacji ta sama próba zapisu przechodzi (bramka czyta bieżący stan konta).
      const write = await writes[0]!.send();

      expect(write.status).toBe(200);

      await admin$(`delete from public.terms_acceptance where user_id = $1`, [plain.id]);
      await admin$(`delete from public.user_collections where owner_user_id = $1`, [plain.id]);
    });

    it("can decline the terms without accepting first", async () => {
      state.session = adminNo;

      const decline = await call(routes.termsDecline!.POST!, "POST", "/api/me/terms-decline", {});

      expect(decline.status).toBe(303);
    });
  });

  describe("an account that has accepted the current terms", () => {
    for (const write of writes) {
      it(`saves: ${write.name}`, async () => {
        state.session = accepted;
        const before = await count(write.table, accepted.id);
        const response = await write.send();

        const text = await response.clone().text();

        expect(write.expectedStatuses, `status ${response.status} ${text}`).toContain(
          response.status,
        );
        expect(await count(write.table, accepted.id)).toBe(before + 1);
      });
    }

    it("lets a curator who accepted use a curator route", async () => {
      state.session = curatorYes;

      const response = await call(
        routes.curatorCollections!.POST!,
        "POST",
        "/api/curator/collections",
        { title: "Szkic z regulaminem", region: "pomorskie" },
      );

      expect(response.status, await response.clone().text()).toBe(201);
    });
  });

  describe("a guest", () => {
    it("still gets 401 from the route, not the terms answer", async () => {
      state.session = null;

      const response = await writes[0]!.send();

      expect(response.status).toBe(401);
    });
  });
});
