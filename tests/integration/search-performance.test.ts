import { randomInt } from "node:crypto";
import { writeFileSync } from "node:fs";

import { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  placeInPublicCollection,
  publishedCollection,
} from "@/features/catalog/infrastructure/public-visibility";
import type { CatalogDeps } from "@/features/catalog/application/catalog-types";
import { searchPublicCatalog } from "@/features/catalog/application/public-search";
import { foldSql } from "@/features/catalog/domain/search";
import {
  parseSuggestionQuery,
  prepareSuggestionList,
  suggestPhrase,
} from "@/features/catalog/domain/search-suggestion";
import { postgresCatalogRepository } from "@/features/catalog/infrastructure/postgres-catalog-repository";
import { createOrmConfig } from "@/lib/db/config";
import { runInGuestContext } from "@/lib/db/user-context";
import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// E12-2, D-E12-10 / E12-Q7: the search scans the tables without an index, with the row policy of
// a guest on every row. This measures it on synthetic data (200 collections, 5 000 places) as
// krajozbior_app (RLS on), not as the owner. The limit of the test is the time limit of the
// // search itself (2 s), measured warm (after warm-up passes) as the median of 12 runs; the plan and
// the times go to the file named by SEARCH_EXPLAIN_OUT, when set (the run notes keep them). The decision whether to add pg_trgm follows from the numbers.
let db: ScratchDatabase;
let app: MikroORM;

const COLLECTIONS = 200;
const PLACES = 5000;

const deps: CatalogDeps = {
  withUserContext: () => {
    throw new Error("not used");
  },
  withGuestContext: (work) => runInGuestContext(app.em, work),
  limiter: { reserve: async () => ({ allowed: true }) },
  repository: postgresCatalogRepository,
  random: (max) => randomInt(max),
};

describe("search on synthetic data (guest, RLS on)", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_search_perf");
    await db.migrate();

    const orgId = (
      await withClient(
        db.adminUrl,
        async (client) =>
          (
            await client.query(
              `insert into public.organizations (name, slug, kind)
               values ('Gmina Perf', 'gmina-perf', 'municipality') returning id`,
            )
          ).rows as { id: string }[],
      )
    )[0]!.id;

    await withClient(db.adminUrl, async (client) => {
      await client.query(
        `insert into public.collections (slug, organization_id, title, summary, region, status)
         select 'perf-' || n, $1, 'Kolekcja ' || n || ' ' || (array['Wieże','Zamki','Młyny','Łódź','Żuławy'])[1 + n % 5],
                'Opis kolekcji numer ' || n, (array['pomorskie','lodzkie','slaskie','opolskie'])[1 + n % 4], 'published'
           from generate_series(1, $2) n`,
        [orgId, COLLECTIONS],
      );
      await client.query(
        `insert into public.places (organization_id, name, address, latitude, longitude)
         select $1, 'Miejsce ' || n || ' ' || (array['Wieża','Zamek','Młyn','Łaźnia','Żuraw'])[1 + n % 5],
                'ul. Przykładowa ' || n || ', Miasto ' || n % 97, 54, 18
           from generate_series(1, $2) n`,
        [orgId, PLACES],
      );
      await client.query(
        `insert into public.collection_places (collection_id, place_id, organization_id, position)
         select c.id, p.id, $1, row_number() over (partition by c.id order by p.name)
           from (select id, row_number() over (order by slug) - 1 as rn from public.collections) c
           join (select id, name, row_number() over (order by name) - 1 as rn from public.places) p
             on p.rn % $2 = c.rn`,
        [orgId, COLLECTIONS],
      );
    });

    app = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
  }, 120_000);

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  it("answers a search over 200 collections and 5 000 places well inside the time limit", async () => {
    const times: number[] = [];
    // One word, two words, five words (the most the search matches separately) and no match.
    const phrases = [
      "wieza",
      "lodz",
      "przykladowa 4",
      "ul przykladowa miasto wieza 12",
      "zzzz nie ma",
    ];

    // Warm-up outside the measurement: two passes over every phrase warm the connection, the
    // plan cache and the page cache. Their outcome and time are ignored (a cold first search on a
    // loaded machine can exceed the 2 s statement timeout, which says nothing about steady state).
    for (let pass = 0; pass < 2; pass += 1) {
      for (const phrase of phrases) {
        await searchPublicCatalog(phrase, undefined, deps);
      }
    }

    for (const phrase of phrases) {
      for (let run = 0; run < 3; run += 1) {
        const started = performance.now();
        const outcome = await searchPublicCatalog(phrase, undefined, deps);

        times.push(performance.now() - started);
        // "timeout" is the 2 s statement timeout of the search itself: a slow sample (it took
        // about 2 s), judged below with the others; any other failure status is a real error.
        expect(["ok", "timeout"], phrase).toContain(outcome.status);
      }
    }

    const sorted = [...times].sort((a, b) => a - b);

    // The hard per-search limit of 2 s (D-E12-10) is enforced by the product itself (statement
    // timeout). The test judges the typical search: the median of 15 warm runs must stay under
    // 2 s. The maximum or p90 of 15 samples is decided by one or two runs, so a short burst of
    // machine load (other processes, the first cold run) would fail it without telling anything.
    // The run notes keep the median before the relevance counting (about 0.6-0.7 s on the same
    // data), so a change that makes the search several times slower is read from there.
    const median = sorted[Math.floor(sorted.length / 2)]!;

    expect(median).toBeLessThan(2000);

    const explain = await runInGuestContext(app.em, async (tx) => {
      const rows = await tx.em.execute<Record<string, string>[]>(
        `explain (analyze, buffers)
         select p.id, p.name, p.address, pc.slug, pc.title
           from public.places p
          cross join lateral (
            select c.slug, c.title
              from public.collection_places cp
              join public.collections c on c.id = cp.collection_id
              join public.organizations o on o.id = c.organization_id
             where cp.place_id = p.id and ${publishedCollection}
             order by c.title, c.slug
             limit 1
          ) pc
          where ${placeInPublicCollection}
            and (${foldSql("p.name")} like ? escape '\\' or ${foldSql("p.address")} like ? escape '\\')
          order by (${foldSql("p.name")} like ? escape '\\') desc, p.name, p.id
          limit 21`,
        ["%wieza%", "%wieza%", "wieza%"],
      );

      return rows.map((row) => row["QUERY PLAN"]).join("\n");
    });

    const report = [
      `Synthetic data: ${COLLECTIONS} collections, ${PLACES} places, role krajozbior_app (RLS on), guest context.`,
      `Search use case, ${sorted.length} measured runs after 2 warm-up passes (ms): min ${sorted[0]!.toFixed(1)}, median ${median.toFixed(1)}, p90 ${sorted[Math.floor(sorted.length * 0.9)]!.toFixed(1)}, max ${sorted.at(-1)!.toFixed(1)}.`,
      "",
      "EXPLAIN (ANALYZE, BUFFERS) of the places query, phrase 'wieza':",
      explain,
    ].join("\n");

    if (process.env.SEARCH_EXPLAIN_OUT !== undefined) {
      writeFileSync(process.env.SEARCH_EXPLAIN_OUT, `${report}\n`, "utf8");
    }
    expect(explain).toContain("Execution Time");
  }, 120_000);
});

// The suggestion for a typo reads every public name once in five minutes and compares a phrase in
// memory. Measured on data of the size of the catalog (1 300 places, 125 collections).
describe("the suggestion for a typo on synthetic data (guest, RLS on)", () => {
  let suggestionDb: ScratchDatabase;
  let suggestionApp: MikroORM;

  beforeAll(async () => {
    suggestionDb = await createScratchDatabase("krajozbior_integration_suggestion_perf");
    await suggestionDb.migrate();

    await withClient(suggestionDb.adminUrl, async (client) => {
      const orgId = (
        (
          await client.query(
            `insert into public.organizations (name, slug, kind)
             values ('Gmina Perf', 'gmina-perf', 'municipality') returning id`,
          )
        ).rows as { id: string }[]
      )[0]!.id;

      await client.query(
        `insert into public.collections (slug, organization_id, title, summary, region, status)
         select 'perf-' || n, $1, 'Ziemia Kolekcyjna ' || n, '', 'pomorskie', 'published'
           from generate_series(1, 125) n`,
        [orgId],
      );
      await client.query(
        `insert into public.places (organization_id, name, address, latitude, longitude)
         select $1, 'Kościół św. Michała Archanioła w Miejscowości ' || n ||
                case when n % 4 = 0 then ' na pomorskim szlaku kolei pomorskich' else '' end,
                'Miejscowość' || n || ', gm. Gmina' || n % 300 || ', woj. pomorskie', 54, 18
           from generate_series(1, 1300) n`,
        [orgId],
      );
      await client.query(
        `insert into public.collection_places (collection_id, place_id, organization_id, position)
         select c.id, p.id, $1, row_number() over (partition by c.id order by p.name)
           from (select id, row_number() over (order by slug) - 1 as rn from public.collections) c
           join (select id, name, row_number() over (order by name) - 1 as rn from public.places) p
             on p.rn % 125 = c.rn`,
        [orgId],
      );
    });

    suggestionApp = await MikroORM.init({
      ...createOrmConfig(suggestionDb.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
  }, 120_000);

  afterAll(async () => {
    await suggestionApp?.close(true);
    await suggestionDb?.drop();
  });

  it("reads and prepares the list and compares a phrase well inside the limits", async () => {
    const median = (times: number[]) =>
      [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)]!;
    const readList = async () =>
      prepareSuggestionList(
        await runInGuestContext(suggestionApp.em, (tx) =>
          postgresCatalogRepository.listSearchSuggestionEntries(tx),
        ),
      );

    await readList(); // warm-up

    const reads: number[] = [];
    let list = await readList();

    for (let run = 0; run < 7; run += 1) {
      const started = performance.now();

      list = await readList();
      reads.push(performance.now() - started);
    }

    expect(list).toHaveLength(1425);

    console.info(`Suggestion, median: read and prepare ${median(reads).toFixed(1)} ms.`);
    expect(median(reads)).toBeLessThan(500);

    // Every phrase on its own, so the cheap ones do not hide the dearest: five words of 15
    // letters, 79 characters, which meet nothing, and a mistyped voivodeship five times, which
    // is close to a word of every address and to three words of every fourth place. The median
    // of 15 runs shrugs off the bursts of a loaded machine.
    const longest = ["a", "b", "c", "d", "e"].map((letter) => letter.repeat(15)).join(" ");
    const repeated = Array(5).fill("pomorskiq").join(" ");

    for (const phrase of ["Mcihała", "koscoil Archanoila", "zzzz nie ma", longest, repeated]) {
      const query = parseSuggestionQuery(phrase)!;
      const compares: number[] = [];

      for (let run = 0; run < 15; run += 1) {
        const started = performance.now();

        suggestPhrase(list, query, null);
        compares.push(performance.now() - started);
      }

      console.info(`Suggestion, median: compare "${phrase}" ${median(compares).toFixed(1)} ms.`);
      expect(median(compares), phrase).toBeLessThan(20);
    }
  }, 120_000);
});
