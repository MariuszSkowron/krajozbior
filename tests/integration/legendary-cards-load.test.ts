import { randomInt, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";

import { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { postgresAlbumRepository } from "@/features/album/infrastructure/postgres-album-repository";
import { confirmOnSiteVisit } from "@/features/visits/application/confirm-on-site-visit";
import type { VisitDeps } from "@/features/visits/application/visit-types";
import { postgresVisitRepository } from "@/features/visits/infrastructure/postgres-visit-repository";
import { createOrmConfig } from "@/lib/db/config";
import { runInUserContext } from "@/lib/db/user-context";
import { LAT, LON } from "../support/card-fixtures";
import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// E6-3d (spec E6, section 9, W7): the load of confirming a visit on site once the cards exist. It
// calls the real use case `confirmOnSiteVisit` (session, shape check, the lock per person, the
// check of the events, the previous visit, the daily limit, the card, the progress) on a throw-away
// database as `krajozbior_app` (RLS on), through the same pool the application uses. Only the
// limiter is a stand-in that always allows, so the measurement does not wait for the limit of 20
// attempts per 10 minutes.
//
// Not part of the normal runs: it needs LEGENDARY_LOAD_TEST=1 (the run takes about a minute and
// its numbers depend on the machine). The report (times, plans) goes to the file named by
// LEGENDARY_LOAD_OUT, when set; the run notes of E6-3d keep it.
//   scenario A: 50 calls per second for 20 s, each a different person (1 000 calls), p95 < 300 ms;
//   scenario B: 5 parallel calls of one person at once (20 persons), the wait for the lock is
//   written down and must stay far below the 15 s statement timeout of the application role.
const enabled = process.env.LEGENDARY_LOAD_TEST === "1";

const USERS = 2000;
const PLACES = 50;
const RATE_PER_SECOND = 50;
const SECONDS = 20;
const CALLS = RATE_PER_SECOND * SECONDS;
const WARM_UP = 60;
const GROUPS = 20;
const GROUP_SIZE = 5;
const P95_LIMIT_MS = 300;
const STATEMENT_TIMEOUT_MS = 15_000;

let db: ScratchDatabase;
let app: MikroORM;

let userIds: string[] = [];
let placeIds: string[] = [];
let eventId = "";

const deps = (): VisitDeps => ({
  withUserContext: (actor, work) => runInUserContext(app.em, actor, work),
  limiter: { reserve: async () => ({ allowed: true }) },
  repository: postgresVisitRepository,
  album: postgresAlbumRepository,
});

const actorOf = (id: string) => ({ id, role: "user" as const });
const bodyOf = () => ({
  latitude: LAT,
  longitude: LON,
  accuracy: 10,
  clientVisitId: randomUUID(),
});

const percentile = (sorted: number[], p: number) =>
  sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)]!;

const summary = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;

  return `n ${sorted.length}, min ${sorted[0]!.toFixed(1)}, mean ${mean.toFixed(1)}, p50 ${percentile(sorted, 0.5).toFixed(1)}, p90 ${percentile(sorted, 0.9).toFixed(1)}, p95 ${percentile(sorted, 0.95).toFixed(1)}, p99 ${percentile(sorted, 0.99).toFixed(1)}, max ${sorted.at(-1)!.toFixed(1)} ms`;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

async function timedCall(userId: string, placeId: string): Promise<number> {
  const started = performance.now();
  const outcome = await confirmOnSiteVisit(actorOf(userId), placeId, bodyOf(), deps());

  const elapsed = performance.now() - started;

  expect(outcome.status).toBe("ok");
  expect(outcome.status === "ok" && outcome.value.result).toBe("recorded");

  return elapsed;
}

describe.skipIf(!enabled)("load of confirming a visit with legendary cards (E6-3d)", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_legendary_load");
    await db.migrate();

    const sql = <T>(text: string, params: unknown[] = []) =>
      withClient(db.adminUrl, async (client) => (await client.query(text, params)).rows as T[]);

    await sql(
      `insert into auth.users (id, name, email)
       select gen_random_uuid(), 'load-' || n, 'load-' || n || '@example.com'
         from generate_series(1, $1) n`,
      [USERS],
    );
    const [{ id: org }] = await sql<{ id: string }>(
      `insert into public.organizations (name, slug, kind)
       values ('Gmina Obciazenia', 'gmina-obciazenia', 'municipality') returning id`,
    );
    const [{ id: collectionId }] = await sql<{ id: string }>(
      `insert into public.collections (slug, organization_id, title, region, status)
       values ('kolekcja-obciazenia', $1, 'Kolekcja obciążenia', 'pomorskie', 'published')
       returning id`,
      [org],
    );

    await sql(
      `insert into public.places (organization_id, name, latitude, longitude, visit_radius_m)
       select $1, 'Miejsce ' || n, $2, $3, 50 from generate_series(1, $4) n`,
      [org, LAT, LON, PLACES],
    );
    await sql(
      `insert into public.collection_places (collection_id, place_id, organization_id, position)
       select $1, p.id, $2, row_number() over (order by p.name)
         from public.places p`,
      [collectionId, org],
    );
    await sql(
      `insert into public.saved_collections (user_id, collection_id)
       select id, $1 from auth.users where email like 'load-%'`,
      [collectionId],
    );
    // One to three earlier visits on site per person, a few days ago (the previous visit that the
    // check of the travel reads), at places of the same collection.
    await sql(
      `insert into public.visits (user_id, place_id, kind, client_visit_id, visited_at)
       select u.id, p.id, 'on_site', gen_random_uuid(),
              now() - interval '3 days' - (k * interval '1 hour')
         from (select id, row_number() over (order by email) as rn
                 from auth.users where email like 'load-%') u
        cross join lateral generate_series(1, 1 + (u.rn % 3)::int) k
         join (select id, row_number() over (order by name) - 1 as rn from public.places) p
           on p.rn = (u.rn + k) % $1`,
      [PLACES],
    );

    // A running event of the whole collection (inserted with triggers off, like the fixtures of
    // E6-3a: an announced event cannot start in the past through the application).
    eventId = randomUUID();
    await withClient(db.adminUrl, async (client) => {
      await client.query("begin");
      await client.query("set local session_replication_role = replica");
      await client.query(
        `insert into public.collection_events
           (id, collection_id, organization_id, name, starts_at, ends_at, scope, status,
            card_category, expected_attendance)
         values ($1, $2, $3, 'Noc Obciążenia', now() - interval '1 hour', now() + interval '3 hours',
                 'all_places', 'announced', 'culture_night', 'up_to_100')`,
        [eventId, collectionId, org],
      );
      await client.query("commit");
    });
    // Autovacuum would have analysed the tables in a real database; do it now so the plans are
    // those of a settled database.
    await sql("analyze");

    userIds = (
      await sql<{ id: string }>(
        `select id from auth.users where email like 'load-%' order by email`,
      )
    ).map((row) => row.id);
    placeIds = (await sql<{ id: string }>(`select id from public.places order by name`)).map(
      (row) => row.id,
    );

    // The default pool of the application (no `pool` option, as in createOrmConfig).
    app = await MikroORM.init(createOrmConfig(db.urls.krajozbior_app));
  }, 180_000);

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  it("keeps p95 under 300 ms at 50 calls per second and the wait for the lock short", async () => {
    const randomPlace = () => placeIds[randomInt(placeIds.length)]!;

    // Warm-up outside the measurement: connections, plan cache, page cache.
    await Promise.all(
      userIds.slice(CALLS, CALLS + WARM_UP).map((id) => timedCall(id, randomPlace())),
    );

    // Scenario A: calls start on a 20 ms grid; every call is a different person with a card to get.
    const origin = performance.now();
    const latencies = await Promise.all(
      userIds.slice(0, CALLS).map(async (id, index) => {
        await sleep(origin + index * (1000 / RATE_PER_SECOND) - performance.now());

        return timedCall(id, randomPlace());
      }),
    );
    const wall = performance.now() - origin;

    // Scenario B: five parallel calls of one person at once, 20 persons one after the other.
    const baseline: number[] = [];
    const slowest: number[] = [];
    const all: number[] = [];

    for (let group = 0; group < GROUPS; group += 1) {
      const id = userIds[CALLS + WARM_UP + group]!;
      const place = randomPlace();
      const times = await Promise.all(
        Array.from({ length: GROUP_SIZE }, () => timedCall(id, place)),
      );

      all.push(...times);
      slowest.push(Math.max(...times));
      baseline.push(Math.min(...times));
    }

    // One call alone, for the reference of scenario B.
    const alone = await timedCall(userIds[CALLS + WARM_UP + GROUPS]!, randomPlace());

    const sorted = [...latencies].sort((a, b) => a - b);
    const p95 = percentile(sorted, 0.95);

    const cards = Number(
      (
        await withClient(
          db.adminUrl,
          async (client) =>
            (
              await client.query(
                `select count(*) as n from public.legendary_cards where event_id = $1`,
                [eventId],
              )
            ).rows,
        )
      )[0].n,
    );

    const plans = await explainPlans();
    const report = [
      `E6-3d load report. Synthetic data: ${USERS} accounts, ${PLACES} places, 1 collection, 1 running event (all places), 1-3 earlier visits per account; role krajozbior_app (RLS on), default pool, real use case confirmOnSiteVisit (limiter stand-in).`,
      "",
      `Scenario A: ${CALLS} calls, one every ${1000 / RATE_PER_SECOND} ms for ${SECONDS} s (wall ${(wall / 1000).toFixed(1)} s), ${WARM_UP} warm-up calls before. Latency of the use case: ${summary(latencies)}.`,
      `Limit: p95 < ${P95_LIMIT_MS} ms; measured p95 ${p95.toFixed(1)} ms.`,
      `Cards granted for the event after the whole run: ${cards}.`,
      "",
      `Scenario B: ${GROUPS} persons, ${GROUP_SIZE} parallel calls each. All calls: ${summary(all)}.`,
      `Fastest call of a group: ${summary(baseline)}.`,
      `Slowest call of a group (= the wait for the lock of the last one): ${summary(slowest)}.`,
      `One call alone, for reference: ${alone.toFixed(1)} ms. Statement timeout of the application role: ${STATEMENT_TIMEOUT_MS} ms.`,
      "",
      plans,
    ].join("\n");

    if (process.env.LEGENDARY_LOAD_OUT !== undefined) {
      writeFileSync(process.env.LEGENDARY_LOAD_OUT, `${report}\n`, "utf8");
    }

    expect(p95).toBeLessThan(P95_LIMIT_MS);
    expect(Math.max(...slowest)).toBeLessThan(STATEMENT_TIMEOUT_MS);
    expect(cards).toBe(CALLS + WARM_UP + GROUPS + 1);
  }, 300_000);
});

// The queries of grant_event_cards() with the plan that the database chooses for them, run the way
// the function runs them: as krajozbior_owner (the owner of the function, security definer) with
// the row policies on, for one person. It is the last account, which the load does not use.
async function explainPlans(): Promise<string> {
  const user = userIds[userIds.length - 1]!;
  const place = placeIds[0]!;
  const queries: [string, string][] = [
    [
      "(1) the events of the moment that cover the place",
      `select array_agg(e.id order by e.starts_at, e.id)
         from public.collection_events e
         join public.collections c on c.id = e.collection_id
         join public.organizations o on o.id = c.organization_id
        where e.status = 'announced'
          and e.starts_at <= now() and now() < e.ends_at
          and c.status = 'published' and o.status = 'approved'
          and exists (select from public.collection_places cp
                       where cp.collection_id = e.collection_id and cp.place_id = '${place}')
          and (e.scope = 'all_places'
               or exists (select from public.collection_event_places ep
                           where ep.event_id = e.id and ep.place_id = '${place}'))`,
    ],
    [
      "(3b) the previous visit on site of the person (the check of the travel)",
      `select pv.visited_at, pp.latitude, pp.longitude, pp.visit_radius_m
         from public.visits pv
         join public.places pp on pp.id = pv.place_id
        where pv.user_id = '${user}' and pv.kind = 'on_site' and pv.id <> gen_random_uuid()
        order by pv.visited_at desc, pv.id
        limit 1`,
    ],
    [
      "(3a) the cards of the person today (the daily limit)",
      `select count(*) from public.legendary_cards lc
        where lc.user_id = '${user}' and lc.granted_at >= date_trunc('day', now())`,
    ],
    [
      "(2) the cards of the person for the events (D2)",
      `select array_agg(lc.event_id) from public.legendary_cards lc
        where lc.user_id = '${user}' and lc.event_id = any (array['${eventId}']::uuid[])`,
    ],
  ];
  const parts: string[] = [];

  await withClient(db.urls.krajozbior_owner, async (client) => {
    await client.query("begin");
    await client.query("select set_config('app.user_id', $1, true)", [user]);
    for (const [title, query] of queries) {
      const { rows } = await client.query<Record<string, string>>(
        `explain (analyze, buffers) ${query}`,
      );

      parts.push(`EXPLAIN (ANALYZE, BUFFERS) ${title}:`, ...rows.map((r) => r["QUERY PLAN"]!), "");
    }
    await client.query("rollback");
  });

  return parts.join("\n");
}
