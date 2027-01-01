import type { Metadata } from "next";
import Link from "next/link";

import { logReadFailure } from "@/app/request-actor";
import { pageOpenGraph } from "@/lib/seo/page-metadata";
import { NOINDEX_FOLLOW } from "@/lib/seo/robots-meta";
import { CollectionCard } from "@/design-system/components/collection-card";
import type {
  RecentCollection,
  SearchPlaceHit,
} from "@/features/catalog/application/catalog-types";
import {
  listAllPublishedCollections,
  searchPublicCatalog,
} from "@/features/catalog/application/public-search";
import { suggestSearchPhrase } from "@/features/catalog/application/search-suggestion";
import {
  REGIONS,
  REGION_LABELS,
  regionsLabelOf,
  type Region,
} from "@/features/catalog/domain/collection";
import { cardCoverImage } from "@/features/catalog/domain/collection-cover";
import { MAX_COLLECTIONS_PER_LIST } from "@/features/catalog/domain/limits";
import { formatPlaceAddress } from "@/features/catalog/domain/place-address";
import { formatPlaceCount } from "@/features/catalog/domain/place-count";
import {
  SEARCH_MAX_LENGTH,
  REGION_LOCATIVE,
  SEARCH_RESULT_LIMIT,
  describeFound,
  formatCollectionCount,
  formatLandCount,
  formatThemeCollectionCount,
} from "@/features/catalog/domain/search";
import { getCatalogDeps } from "@/features/catalog/infrastructure/catalog-deps";

import catalog from "../catalog.module.css";
import { ResultAnnouncer } from "./result-announcer";
import { SearchForm } from "./search-form";
import styles from "./search.module.css";

// Rendered on every request (proxy: `Cache-Control: private, no-store`). The results are
// public, always read in the guest context: a signed-in curator sees what a guest sees.
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

// The tab title follows the heading of the page: results for a usable phrase, otherwise the
// list of all collections.
export async function generateMetadata({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<Metadata> {
  const phrase = (first((await searchParams).q) ?? "").trim();
  const usable = phrase.length >= 2 && phrase.length <= SEARCH_MAX_LENGTH;
  const rawRegion = first((await searchParams).region);
  const region = REGIONS.find((code) => code === rawRegion);
  const listTitle =
    region === undefined
      ? "Wszystkie kolekcje"
      : `Kolekcje: ${REGION_LABELS[region].toLowerCase()}`;

  const title = usable ? `Wyniki dla „${phrase}” — Krajozbiór` : `${listTitle} — Krajozbiór`;
  // The description and the preview describe the list the page points to, never a phrase.
  const description =
    region === undefined
      ? "Kolekcje zamków, cerkwi, synagog, wież i rezerwatów w całej Polsce, według krain i tematów."
      : `Województwo ${REGION_LABELS[region].toLowerCase()}: kolekcje zamków, cerkwi, wież i innych ciekawych miejsc.`;
  const canonical = region === undefined ? "/search" : `/search?region=${region}`;

  return {
    title,
    description,
    // A region list is its own page; a phrase never is: its results are endless addresses, so
    // they stay out of search results and point back to the list (SEO PR-A).
    alternates: { canonical },
    ...pageOpenGraph({ title, description, path: canonical }),
    ...(phrase === "" ? {} : NOINDEX_FOLLOW),
  };
}

// A failure of the database is logged by class only and handled by error.tsx next to this page
// (a server error with a Polish message), never shown as "no results".
async function load(phrase: string | undefined, region: string | undefined) {
  const deps = getCatalogDeps();

  try {
    const outcome = await searchPublicCatalog(phrase, region, deps);

    if (outcome.status === "none" || outcome.status === "invalid") {
      return { ...outcome, all: await listAllPublishedCollections(region, deps) };
    }

    return outcome;
  } catch (error) {
    logReadFailure("Public search", error);

    throw new Error("Public search failed");
  }
}

function CollectionResults({
  collections,
}: Readonly<{ collections: readonly RecentCollection[] }>) {
  return (
    <ul className={styles.cards}>
      {collections.map((collection) => (
        <li key={collection.id}>
          <CollectionCard
            href={`/collections/${collection.slug}`}
            title={collection.title}
            regionLabel={regionsLabelOf(collection)}
            cover={cardCoverImage(collection.cover)}
            note={`${formatPlaceCount(collection.placeCount)} · ${collection.organization.name}`}
            layout="row"
          />
        </li>
      ))}
    </ul>
  );
}

function PlaceResults({ places }: Readonly<{ places: readonly SearchPlaceHit[] }>) {
  return (
    <ul className={catalog.list}>
      {places.map((place) => (
        <li key={place.id} className={catalog.item}>
          <Link className={catalog.itemLink} href={`/places/${place.id}`}>
            <span className={catalog.itemTitle}>{place.name}</span>
            <span className={catalog.itemMeta}>{formatPlaceAddress(place.address)}</span>
            <span className={catalog.itemMeta}>Kolekcja: {place.collection.title}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

// Część listy wszystkich kolekcji: nagłówek z liczbą (cel odnośnika, fokus po przejściu z niego)
// i zwarte karty. Pusta część nie jest rysowana.
function CollectionPart({
  id,
  heading,
  collections,
}: Readonly<{ id: string; heading: string; collections: readonly RecentCollection[] }>) {
  return (
    <section className={styles.section} aria-labelledby={id}>
      <h2 id={id} tabIndex={-1} className={styles.partHeading}>
        {heading}
      </h2>
      <CollectionResults collections={collections} />
    </section>
  );
}

// "Wszystkie kolekcje": krainy i kolekcje tematyczne osobno, a nad nimi odnośniki do obu części
// (gdy są obie). Przy braku kolekcji zostaje samo zdanie.
function AllCollections({
  lands,
  themes,
  region,
}: Readonly<{
  lands: readonly RecentCollection[];
  themes: readonly RecentCollection[];
  region: Region | null;
}>) {
  if (lands.length === 0 && themes.length === 0) {
    return (
      <p>
        {region === null
          ? "Nie ma jeszcze opublikowanych kolekcji."
          : `W województwie ${REGION_LOCATIVE[region]} nie ma jeszcze opublikowanych kolekcji.`}
        {region === null ? null : (
          <>
            {" "}
            <Link href="/search">Zobacz wszystkie kolekcje</Link>
          </>
        )}
      </p>
    );
  }

  return (
    <>
      {lands.length > 0 && themes.length > 0 ? (
        <nav aria-label="Rodzaje kolekcji" className={styles.partLinks}>
          <a href="#krainy">Krainy ({lands.length})</a>
          <a href="#kolekcje-tematyczne">Kolekcje tematyczne ({themes.length})</a>
        </nav>
      ) : null}
      {lands.length === 0 ? null : (
        <CollectionPart id="krainy" heading={formatLandCount(lands.length)} collections={lands} />
      )}
      {themes.length === 0 ? null : (
        <CollectionPart
          id="kolekcje-tematyczne"
          heading={formatThemeCollectionCount(themes.length)}
          collections={themes}
        />
      )}
    </>
  );
}

// Komunikat dla czytnika ekranu: liczby tylko niepustych części („89 krain i 36 kolekcji
// tematycznych”), nigdy „0 kolekcji tematycznych”.
function describeAll(lands: number, themes: number): string {
  if (lands === 0 && themes === 0) {
    return formatCollectionCount(0);
  }

  return [
    lands === 0 ? null : formatLandCount(lands),
    themes === 0 ? null : formatThemeCollectionCount(themes),
  ]
    .filter((part) => part !== null)
    .join(" i ");
}

// `/search`: a phrase gives the matching collections and places; no phrase gives "Wszystkie
// kolekcje" with the region filter (E12-2, D-E12-4).
export default async function SearchPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const rawPhrase = first(params.q);
  const outcome = await load(rawPhrase, first(params.region));
  const formPhrase = (rawPhrase ?? "").slice(0, SEARCH_MAX_LENGTH * 2);

  if (outcome.status === "timeout" || outcome.status === "busy") {
    return (
      <div className={`content-width-wide ${styles.page}`}>
        <h1>Szukaj miejsc i kolekcji</h1>
        <SearchForm id="search" phrase={formPhrase} withRegion />
        <p role="alert" className={`${styles.notice} ${styles.noticeDanger}`}>
          {outcome.status === "busy"
            ? "Wyszukiwarka jest teraz zajęta. Spróbuj za chwilę."
            : "Wyszukiwanie trwa zbyt długo. Wpisz dokładniejszą nazwę."}
        </p>
      </div>
    );
  }

  if (outcome.status === "ok") {
    const { collections, places, region } = outcome;
    const found = describeFound(
      collections.length,
      places.length,
      { collections: outcome.moreCollections, places: outcome.morePlaces },
      outcome.firstSection,
    );
    const empty = collections.length === 0 && places.length === 0;
    // Only after an empty result; without a suggestion the page stays as it is.
    const suggestion = empty
      ? await suggestSearchPhrase(outcome.phrase, region ?? undefined, getCatalogDeps(), (error) =>
          logReadFailure("Search suggestion", error),
        )
      : null;
    const nothing = `Nic nie znaleziono dla „${outcome.phrase}”${region === null ? "" : ` w województwie ${REGION_LOCATIVE[region]}`}.`;
    // The more relevant part first (the announcer names the parts in the same order).
    const collectionsSection =
      collections.length === 0 ? null : (
        <section className={styles.section} aria-labelledby="wyniki-kolekcje">
          <h2 id="wyniki-kolekcje">Kolekcje</h2>
          <CollectionResults collections={collections} />
        </section>
      );
    const placesSection =
      places.length === 0 ? null : (
        <section className={styles.section} aria-labelledby="wyniki-miejsca">
          <h2 id="wyniki-miejsca">Miejsca</h2>
          <PlaceResults places={places} />
        </section>
      );

    return (
      <div className={`content-width-wide ${styles.page}`}>
        <h1>
          {empty
            ? `Nic nie znaleziono dla „${outcome.phrase}”`
            : `${found} dla „${outcome.phrase}”`}
        </h1>
        {/* Województwo w komunikacie o braku wyników: po „Szukaj w całej Polsce” treść regionu
            `status` się zmienia, więc czytnik ekranu ją ogłasza. */}
        <ResultAnnouncer
          message={
            empty
              ? `${nothing}${suggestion === null ? "" : ` Może chodziło o: ${suggestion.replace(/\.+$/, "")}.`}`
              : `${found}.`
          }
        />
        <SearchForm id="search" phrase={outcome.phrase} region={region} withRegion />
        {outcome.moreCollections || outcome.morePlaces ? (
          <p role="status" className={styles.notice}>
            Pokazujemy pierwszych {SEARCH_RESULT_LIMIT} wyników. Doprecyzuj wyszukiwanie.
          </p>
        ) : null}
        {empty ? (
          <div className={styles.empty}>
            <p>
              {region === null
                ? "Nie mamy jeszcze miejsca ani kolekcji o takiej nazwie."
                : `W województwie ${REGION_LOCATIVE[region]} nie mamy jeszcze miejsca ani kolekcji o takiej nazwie.`}
            </p>
            {suggestion === null ? null : (
              <Link
                className={styles.emptyLink}
                href={`/search?q=${encodeURIComponent(suggestion)}${region === null ? "" : `&region=${region}`}`}
              >
                Może chodziło o: {suggestion}
              </Link>
            )}
            {region === null ? null : (
              <Link
                className={styles.emptyLink}
                href={`/search?q=${encodeURIComponent(outcome.phrase)}`}
              >
                Szukaj w całej Polsce
              </Link>
            )}
            <Link className={styles.emptyLink} href="/search">
              Zobacz wszystkie kolekcje
            </Link>
          </div>
        ) : null}
        {outcome.firstSection === "places" ? placesSection : collectionsSection}
        {outcome.firstSection === "places" ? collectionsSection : placesSection}
      </div>
    );
  }

  const { all, region } = outcome;
  const count = describeAll(all.lands.length, all.themes.length);
  const heading =
    region === null ? "Wszystkie kolekcje" : `Kolekcje: ${REGION_LABELS[region].toLowerCase()}`;
  const message =
    outcome.status === "invalid"
      ? outcome.reason === "too_short"
        ? "Wpisz co najmniej 2 znaki."
        : `Wpisz najwyżej ${SEARCH_MAX_LENGTH} znaków.`
      : null;

  return (
    <div className={`content-width-wide ${styles.page}`}>
      <h1>{heading}</h1>
      <ResultAnnouncer message={`${heading}: ${count}.`} />
      <SearchForm id="search" phrase={formPhrase} region={region} withRegion />
      {message === null ? null : (
        <p role="alert" className={`${styles.notice} ${styles.noticeDanger}`}>
          {message}
        </p>
      )}
      {all.truncated ? (
        <p role="status" className={styles.notice}>
          Pokazujemy pierwszych {formatCollectionCount(MAX_COLLECTIONS_PER_LIST)}. Wybierz
          województwo albo wpisz frazę.
        </p>
      ) : null}
      <AllCollections lands={all.lands} themes={all.themes} region={region} />
    </div>
  );
}
