import { randomInt, randomUUID } from "node:crypto";

import { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { CatalogDeps } from "@/features/catalog/application/catalog-types";
import { listSitemapCatalog } from "@/features/catalog/application/public-catalog";
import { postgresCatalogRepository } from "@/features/catalog/infrastructure/postgres-catalog-repository";
import type { NewsReadDeps } from "@/features/news/application/news-read-types";
import { listSitemapNews } from "@/features/news/application/public-news";
import { postgresNewsReadRepository } from "@/features/news/infrastructure/postgres-news-read-repository";
import { createOrmConfig } from "@/lib/db/config";
import { runInGuestContext, runInUserContext } from "@/lib/db/user-context";
import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// SEO PR-A: the reads that feed the sitemap, on the real database, as krajozbior_app in the guest
// context (the role of every public read). Only what a guest can open appears: no draft, no
// withdrawn item, nothing of a suspended organization, no private collection of an explorer, and
// no place that lies in no public collection.
let db: ScratchDatabase;
let app: MikroORM;

const curator = { id: randomUUID(), email: "cur-sitemap@example.com" };
const explorer = { id: randomUUID(), email: "exp-sitemap@example.com" };

let orgOk = "";
let orgSuspended = "";

const admin$ = <T>(sql: string, params: unknown[] = []) =>
  withClient(db.adminUrl, async (client) => (await client.query(sql, params)).rows as T[]);
const as = (actor: { id: string }, sql: string, params: unknown[] = []) =>
  runInUserContext(app.em, actor, ({ em }) => em.execute<Record<string, unknown>[]>(sql, params));

const deps: CatalogDeps = {
  withUserContext: (actor, work) => runInUserContext(app.em, actor, work),
  withGuestContext: (work) => runInGuestContext(app.em, work),
  limiter: { reserve: async () => ({ allowed: true }) },
  repository: postgresCatalogRepository,
  random: (max) => randomInt(max),
};
const newsDeps: NewsReadDeps = {
  withGuestContext: (work) => runInGuestContext(app.em, work),
  repository: postgresNewsReadRepository,
};

const collection = async (organizationId: string, slug: string) =>
  (
    await as(
      curator,
      `insert into public.collections (slug, organization_id, title, summary, region)
       values (?, ?, ?, 'Opis', 'pomorskie') returning id`,
      [slug, organizationId, `Tytuł ${slug}`],
    )
  )[0]!.id as string;

const place = async (organizationId: string, name: string) =>
  (
    await as(
      curator,
      `insert into public.places (organization_id, name, description, address, access_info, latitude, longitude)
       values (?, ?, 'Opis miejsca', 'Tczew', 'Wejście', 54.09, 18.79) returning id`,
      [organizationId, name],
    )
  )[0]!.id as string;

const link = (collectionId: string, placeId: string, organizationId: string) =>
  as(
    curator,
    `insert into public.collection_places (collection_id, place_id, organization_id, position)
     values (?, ?, ?, 1)`,
    [collectionId, placeId, organizationId],
  );

const setStatus = (collectionId: string, status: string) =>
  as(curator, `update public.collections set status = ? where id = ? returning id`, [
    status,
    collectionId,
  ]);

async function putNews(organizationId: string, slug: string, status: string): Promise<void> {
  const id = randomUUID();

  await withClient(db.urls.krajozbior_ops, async (client) => {
    const write = (value: string) =>
      client.query(
        `select put_result from public.ops_put_news($1, $2, $3, 'guide', $4, 'Krótki tekst.', '', null, null, null, null, $5)`,
        [id, organizationId, slug, `Wpis ${slug}`, value],
      );

    await write(status === "withdrawn" ? "published" : status);
    if (status === "withdrawn") {
      await write("withdrawn");
    }
  });
}

describe("the reads for the sitemap (guest context)", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_sitemap_read");
    await db.migrate();

    for (const { id, email } of [curator, explorer]) {
      await admin$(`insert into auth.users (id, name, email) values ($1, $2, $3)`, [
        id,
        email.split("@")[0],
        email,
      ]);
    }

    const org = async (name: string, slug: string) => {
      const [{ id }] = await admin$<{ id: string }>(
        `insert into public.organizations (name, slug, kind) values ($1, $2, 'municipality') returning id`,
        [name, slug],
      );

      await admin$(
        `insert into public.organization_members (organization_id, user_id) values ($1, $2)`,
        [id, curator.id],
      );

      return id;
    };

    orgOk = await org("Gmina OK", "gmina-ok");
    orgSuspended = await org("Gmina zawieszona", "gmina-zawieszona");

    app = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
  }, 60_000);

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  it("lists only published collections and places of public collections, with the date of the change", async () => {
    const published = await collection(orgOk, "opublikowana-aaaaaa");
    const publishedPlace = await place(orgOk, "Miejsce publiczne");

    await link(published, publishedPlace, orgOk);
    await setStatus(published, "published");

    const draft = await collection(orgOk, "szkic-bbbbbb");
    const draftPlace = await place(orgOk, "Miejsce ze szkicu");

    await link(draft, draftPlace, orgOk);

    const withdrawn = await collection(orgOk, "wycofana-cccccc");
    const withdrawnPlace = await place(orgOk, "Miejsce z wycofanej");

    await link(withdrawn, withdrawnPlace, orgOk);
    await setStatus(withdrawn, "published");
    await setStatus(withdrawn, "draft");

    const orphanPlace = await place(orgOk, "Miejsce bez kolekcji");

    const suspended = await collection(orgSuspended, "zawieszona-dddddd");
    const suspendedPlace = await place(orgSuspended, "Miejsce zawieszonej");

    await link(suspended, suspendedPlace, orgSuspended);
    await setStatus(suspended, "published");
    await admin$(`update public.organizations set status = 'suspended' where id = $1`, [
      orgSuspended,
    ]);

    // A private collection of an explorer (another table) with a title that must never appear.
    await admin$(
      `insert into public.user_collections (owner_user_id, title, region)
       values ($1, 'Prywatna-odkrywcy-eeeeee', 'pomorskie')`,
      [explorer.id],
    );

    const { collections, places } = await listSitemapCatalog(deps, 50_000);

    expect(collections.map(({ slug }) => slug)).toEqual(["opublikowana-aaaaaa"]);
    expect(collections[0]!.updatedAt).toBeInstanceOf(Date);
    // The regions of the collection (the main one) feed the region pages of the sitemap.
    expect(collections[0]!.regions).toEqual(["pomorskie"]);
    expect(places.map(({ id }) => id)).toEqual([publishedPlace]);
    expect(places[0]!.updatedAt).toBeInstanceOf(Date);

    const everything = JSON.stringify({ collections, places });

    for (const hidden of [
      draft,
      withdrawn,
      suspended,
      draftPlace,
      withdrawnPlace,
      orphanPlace,
      suspendedPlace,
    ]) {
      expect(everything).not.toContain(hidden);
    }
    expect(everything).not.toContain("eeeeee");
  });

  it("keeps drafts out even in the context of their curator: the conditions are in the query, not only in the policy", async () => {
    const asCurator = await listSitemapCatalog(
      { ...deps, withGuestContext: (work) => runInUserContext(app.em, curator, work) },
      50_000,
    );

    expect(asCurator.collections.map(({ slug }) => slug)).toEqual(["opublikowana-aaaaaa"]);
    expect(asCurator.places).toHaveLength(1);
  });

  it("respects the limit", async () => {
    const extra = await collection(orgOk, "druga-ffffff");
    const extraPlace = await place(orgOk, "Drugie publiczne");

    await link(extra, extraPlace, orgOk);
    await setStatus(extra, "published");

    const limited = await listSitemapCatalog(deps, 1);

    expect(limited.collections).toHaveLength(1);
    expect(limited.places).toHaveLength(1);
  });

  it("lists only published news of approved organizations", async () => {
    await putNews(orgOk, "wpis-opublikowany", "published");
    await putNews(orgOk, "wpis-szkic", "draft");
    await putNews(orgOk, "wpis-wycofany", "withdrawn");
    // A published item of a suspended organization (suspended in the first test) stays out.
    await putNews(orgSuspended, "wpis-zawieszonej", "published");

    const slugs = (await listSitemapNews(50_000, newsDeps)).map(({ slug }) => slug);

    expect(slugs).toEqual(["wpis-opublikowany"]);
  });
});
