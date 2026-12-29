import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

import { getRequestActor, logReadFailure, loginHref, signupHref } from "@/app/request-actor";
import { CollectionContext } from "@/app/shell/collection-context";
import { getCollectionProgress } from "@/features/album/application/saved-collections";
import { getAlbumDeps } from "@/features/album/infrastructure/album-deps";
import { progressCounts } from "@/features/album/domain/progress";
import type {
  PublishedCollection,
  RelatedCollection,
} from "@/features/catalog/application/catalog-types";
import {
  getPublishedCollection,
  listRelatedCollections,
} from "@/features/catalog/application/public-catalog";
import { SAVE_INTENT_PARAM, SAVE_INTENT_VALUE } from "@/features/album/domain/save-intent";
import { listMyCardsOfCollection, listMyHeldEventIds } from "@/features/cards/application/cards";
import { CARDS_IN_COLLECTION_TEXTS, MY_CARDS_PATH } from "@/features/cards/domain/stash-texts";
import { getCardsDeps } from "@/features/cards/infrastructure/cards-deps";
import { toCardView, type CardView } from "@/features/cards/ui/card-view";
import { CardsShelf } from "@/features/cards/ui/cards-shelf";
import type { Actor } from "@/features/identity/domain/actor";
import {
  STATE_FILTERS,
  STATE_FILTER_LABELS,
  albumHref,
  countByState,
  filterByState,
  formatUpdateDate,
  parseStateFilter,
  parseView,
  type VisitKind,
} from "@/features/catalog/domain/album-view";
import { landLine, regionsLabelOf } from "@/features/catalog/domain/collection";
import {
  metaDescription,
  ogDescription,
  ogCoverDescription,
  ogImageUrl,
} from "@/features/catalog/domain/collection-cover";
import { closedUntil } from "@/features/catalog/domain/place-availability";
import { listCollectionEvents } from "@/features/events/application/public-events";
import {
  collectionCardPlaceIds,
  collectionEventBars,
  type CardPlace,
  type CollectionEvent,
  type EventAudience,
} from "@/features/events/domain/event-notice";
import { getEventsReadDeps } from "@/features/events/infrastructure/events-read-deps";
import { isEventsAnnounceEnabled } from "@/lib/config/env";
import { JsonLdScript } from "@/lib/seo/json-ld-script";
import { pageOpenGraph, photoPreviewImage, SITE_DESCRIPTION } from "@/lib/seo/page-metadata";
import { collectionJsonLd } from "@/lib/seo/structured-data";
import { siteUrl } from "@/lib/site-url";
import { formatPlaceCount } from "@/features/catalog/domain/place-count";
import { warsawToday } from "@/lib/time/warsaw-today";
import { getCatalogDeps } from "@/features/catalog/infrastructure/catalog-deps";
import { listMyVisitKindsOfCollection } from "@/features/visits/application/mark-past-visits";
import { getVisitDeps } from "@/features/visits/infrastructure/visit-deps";

import { EventBars } from "../../event-notice/event-bar";
import albumStyles from "../../my/collections/collections.module.css";
import styles from "../../catalog.module.css";
import panelStyles from "./album.module.css";
import mapStyles from "./collection-map.module.css";
import { CollectionCover, CoverProgress } from "./collection-cover";
import { CollectionMapLoader } from "./collection-map-loader";
import { CollectionPlaces } from "./collection-places";
import { PlaceTile } from "./place-tile";
import { LandLineText, RelatedCollections, type RelatedProgress } from "./related-collections";
import { SaveCollectionButton } from "./save-collection-button";
import { SaveIntentLink } from "./save-intent-link";

// Rendered on every request and never cached by a shared cache (src/proxy.ts
// sets `Cache-Control: private, no-store`): later this page also shows the
// signed-in explorer's progress, which must not reach anyone else.
export const dynamic = "force-dynamic";

type Params = Promise<{ slug: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// The page and its title share one read per request. A guest read: a draft, a
// withdrawn collection, one of an unapproved organization and a missing slug all
// give `not_found`. A failure of the database is `failed`, never a 404.
/** Najwyżej tyle znaków ma opis w podglądzie linku (streszczenie razem z podpisem okładki). */
const OG_TOTAL_MAX = 200;

const load = cache(async (slug: string) => {
  try {
    return await getPublishedCollection(slug, getCatalogDeps());
  } catch (error) {
    logReadFailure("Public collection read", error);

    return { status: "failed" } as const;
  }
});

// What the page adds for the visitor: a guest is sent to sign in and back here;
// a signed-in explorer gets the save button and their own progress. A failure
// of the album read (or of the session lookup) leaves the public page whole,
// without the personal part, and is logged by class only.
async function loadAlbum(collectionId: string, slug: string) {
  try {
    const actor = await getRequestActor();

    if (actor === null) {
      return {
        kind: "guest",
        loginHref: loginHref(`/collections/${slug}?${SAVE_INTENT_PARAM}=${SAVE_INTENT_VALUE}`),
        signupHref: signupHref(`/collections/${slug}?${SAVE_INTENT_PARAM}=${SAVE_INTENT_VALUE}`),
      } as const;
    }

    const view = await getCollectionProgress(actor, collectionId, getAlbumDeps());

    if (view.status !== "ok") {
      return { kind: "none" } as const;
    }

    // The kinds of the explorer's visits mark the places in the list. A failed
    // read leaves the plain list (kinds: null), like the failures above.
    let kinds: Map<string, VisitKind> | null = null;

    try {
      const answer = await listMyVisitKindsOfCollection(actor, collectionId, getVisitDeps());

      kinds =
        answer.status === "ok"
          ? new Map(answer.value.map((visit) => [visit.placeId, visit.kind]))
          : null;
    } catch (error) {
      logReadFailure("Collection visit kinds read", error);
    }

    // The explorer's own legendary cards of this collection (E6-5, D-E6-13; class PRIV). This is
    // the only place the page reads them: not `generateMetadata`, not the guest read `load`, not
    // the map. A failed read leaves the page without the section (cards: null).
    let cards: CardView[] | null = null;

    try {
      const answer = await listMyCardsOfCollection(actor, collectionId, getCardsDeps());

      cards = answer.status === "ok" ? answer.value.map(toCardView) : null;
    } catch (error) {
      logReadFailure("Collection cards read", error);
    }

    return {
      kind: "explorer",
      actor,
      saved: view.value.saved,
      progress: view.value.progress,
      kinds,
      cards,
    } as const;
  } catch (error) {
    logReadFailure("Collection album read", error);

    return { kind: "unavailable" } as const;
  }
}

// The bar of an event with a special card (E6-2): a public read, the same for a guest and a
// signed-in explorer. Its own `try/catch`: a failed read leaves the page without the bar. The read
// is started before the album is read (the two do not depend on each other); only the choice of
// the sentences needs the audience, which comes from the album. The promise never rejects.
function startEventsRead(collectionId: string) {
  return listCollectionEvents(collectionId, getEventsReadDeps()).catch((error: unknown) => {
    logReadFailure("Collection events read", error);

    return null;
  });
}

// Which of the shown events the signed-in explorer has a card of (P-2; class PRIV, read in the
// context of the owner). Only with the card switch on: the state of the owner is part of the
// promise of a card. Its own `try/catch`: a failed read shows the bar as for a person without the
// card (R8). At most `EVENT_BARS_LIMIT` events come from the read, so the limit cannot be hit.
async function loadHeldEvents(
  actor: Actor | null,
  events: readonly CollectionEvent[],
): Promise<ReadonlySet<string>> {
  const ids = events.filter((event) => event.status === "announced").map((event) => event.id);

  if (actor === null || ids.length === 0 || !isEventsAnnounceEnabled()) {
    return new Set();
  }

  try {
    const answer = await listMyHeldEventIds(actor, ids, getCardsDeps());

    return answer.status === "ok" ? answer.value : new Set();
  } catch (error) {
    logReadFailure("Collection held events read", error);

    return new Set();
  }
}

// The bars and the places whose tile says "Daje kartę" come from one reading of the events: the
// number "N z M" and the marks cannot disagree. `places` are all the places of the collection (M),
// not only the ones the filter shows; `held` are the events whose card the explorer has.
async function loadEventBars(
  eventsRead: ReturnType<typeof startEventsRead>,
  audience: EventAudience,
  places: readonly CardPlace[],
  actor: Actor | null,
) {
  const events = await eventsRead;

  if (events === null) {
    return { bars: [], cardPlaceIds: new Set<string>() };
  }

  const held = await loadHeldEvents(actor, events);

  const context = { now: new Date(), announceEnabled: isEventsAnnounceEnabled(), audience };

  return {
    bars: collectionEventBars(events, context, { places, held }),
    cardPlaceIds: collectionCardPlaceIds(events, places, context, held),
  };
}

// The second layer: collections of the other kind that share places with this one (a land and
// its theme collections). Its own `try/catch`: a failed read leaves the page without the
// section or the line (the class of the error is logged, nothing else).
async function loadRelated(collection: Pick<PublishedCollection, "id" | "kind">) {
  try {
    return await listRelatedCollections(collection, getCatalogDeps());
  } catch (error) {
    logReadFailure("Related collections read", error);

    return [];
  }
}

// The explorer's progress on each card of a land (at most MAX_RELATED_COLLECTIONS reads); a
// failed read hides only the progress of that card.
async function loadRelatedProgress(
  actor: Actor,
  related: readonly RelatedCollection[],
): Promise<RelatedProgress> {
  const progress = new Map<string, { visited: number; total: number }>();

  await Promise.all(
    related.map(async ({ id }) => {
      try {
        const answer = await getCollectionProgress(actor, id, getAlbumDeps());

        if (answer.status === "ok" && answer.value.progress.kind === "progress") {
          progress.set(id, progressCounts(answer.value.progress));
        }
      } catch (error) {
        logReadFailure("Related collection progress read", error);
      }
    }),
  );

  return progress;
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const result = await load((await params).slug);

  if (result.status !== "ok") {
    return {};
  }

  const title = `${result.value.title} — Krajozbiór`;
  // Adres bez parametrów (`?widok=`, `?stan=`, `?zapisz=`): ta sama treść pod jednym adresem.
  const path = `/collections/${result.value.slug}`;
  const alternates = { canonical: path };
  // Podgląd linku ze zdjęciem (E4-3, Q18): `og:image` z okładki, JPEG 1200 px. Adres bezwzględny
  // z `BETTER_AUTH_URL`; bez okładki albo bez tego adresu podgląd dostaje obraz domyślny.
  const image = ogImageUrl(process.env.BETTER_AUTH_URL, result.value.cover);

  const cover = result.value.cover;
  // Opis strony z streszczenia kolekcji (inaczej każda kolekcja pokazywałaby w linku ten sam
  // slogan serwisu); bez streszczenia zostaje opis serwisu z `layout.tsx`.
  const summary = metaDescription(result.value.summary);
  const withSummary = summary === "" ? {} : { description: summary };

  // Bez okładki podgląd dostaje obraz domyślny serwisu (SEO PR-B).
  if (image === null || cover === null) {
    return {
      title,
      ...withSummary,
      alternates,
      ...pageOpenGraph({ title, description: summary === "" ? SITE_DESCRIPTION : summary, path }),
    };
  }

  // Do opisu podglądu dochodzi autor i licencja okładki (licencje CC wymagają uznania
  // autorstwa); `alt` obrazu to opis zdjęcia.
  const credit = ogCoverDescription(cover);
  // Podpis licencji jest na końcu i musi zostać cały, więc w podglądzie skracamy streszczenie
  // tak, by całość mieściła się w 200 znakach.
  const description = ogDescription(result.value.summary, credit, OG_TOTAL_MAX);

  return {
    title,
    ...withSummary,
    alternates,
    ...pageOpenGraph({
      title,
      description,
      path,
      image: photoPreviewImage(image, cover.placeName),
    }),
  };
}

export default async function CollectionPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams?: SearchParams;
}) {
  const result = await load((await params).slug);

  if (result.status === "not_found") {
    notFound();
  }

  if (result.status === "failed") {
    // Handled by error.tsx next to this page: a server error with a Polish message.
    throw new Error("Public collection read failed");
  }

  const collection = result.value;
  const query = (await searchParams) ?? {};
  const eventsRead = startEventsRead(collection.id);
  const album = await loadAlbum(collection.id, collection.slug);
  const related = await loadRelated(collection);
  const today = warsawToday(new Date());
  const eventPlaces: CardPlace[] = collection.places.map((place) => ({
    id: place.id,
    name: place.name,
    closedUntil: closedUntil(place.unavailableUntil, today),
  }));
  const { bars: eventBars, cardPlaceIds: eventCardPlaceIds } = await loadEventBars(
    eventsRead,
    album.kind === "guest" ? "guest" : album.kind === "explorer" ? "signed_in" : "unknown",
    eventPlaces,
    album.kind === "explorer" ? album.actor : null,
  );
  // The card of the owner is on this page when the section "Twoje karty" is (an unsealed or sealed
  // card both appear there); when the read of the cards failed, the way leads to "Moje kolekcje".
  const heldHref =
    album.kind === "explorer" && album.cards !== null && album.cards.length > 0
      ? "#twoje-karty"
      : MY_CARDS_PATH;
  const relatedProgress: RelatedProgress =
    collection.kind === "land" && album.kind === "explorer"
      ? await loadRelatedProgress(album.actor, related)
      : new Map();
  const landLineOfTheme =
    collection.kind === "land"
      ? null
      : landLine(
          collection.placeCount,
          related.map(({ slug, title, sharedPlaces }) => ({ slug, title, sharedPlaces })),
        );
  const kinds = album.kind === "explorer" ? album.kinds : null;
  const stan = kinds === null ? "wszystkie" : parseStateFilter(query.stan);
  const widok = parseView(query.widok);
  const shown = kinds === null ? collection.places : filterByState(collection.places, stan, kinds);
  // Miejsca z kartą odkrywcy dostają znak na kafelku (także po filtrze „Odwiedzone”). Zbiór jest
  // pusty dla gościa, innego odkrywcy i przy błędzie odczytu kart (`cards: null`).
  const legendaryPlaceIds = new Set<string>(
    album.kind === "explorer" && album.cards !== null
      ? album.cards.flatMap((card) => (card.placeId === null ? [] : [card.placeId]))
      : [],
  );
  const counts =
    kinds === null
      ? null
      : countByState(
          collection.places.map((place) => place.id),
          kinds,
        );

  return (
    <div className={`content-width-wide ${styles.page}`}>
      <JsonLdScript data={collectionJsonLd(collection, siteUrl(), process.env.BETTER_AUTH_URL)} />
      <CollectionContext active={album.kind === "explorer" && album.saved} />
      <CollectionCover
        cover={collection.cover}
        eyebrow={`Kolekcja · ${regionsLabelOf(collection)}`}
        collectionSlug={collection.slug}
      >
        <h1>{collection.title}</h1>
        {album.kind === "explorer" ? (
          <CoverProgress
            {...progressCounts(album.progress)}
            label={`Twój postęp w kolekcji ${collection.title}`}
          />
        ) : null}
      </CollectionCover>
      <div className={panelStyles.intro}>
        <div className={panelStyles.introText}>
          {collection.summary === "" ? null : (
            <p className={styles.summary}>{collection.summary}</p>
          )}
          {landLineOfTheme === null ? null : (
            <LandLineText
              line={landLineOfTheme}
              placeCount={collection.placeCount}
              placesInLands={related[0]?.placesInRelated ?? 0}
            />
          )}
          <p className={panelStyles.curator}>
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z" />
            </svg>
            Kurator: {collection.organization.name}
          </p>
          <p className={panelStyles.updated}>
            {formatPlaceCount(collection.placeCount)} · aktualizacja{" "}
            {formatUpdateDate(collection.contentUpdatedAt)}
          </p>
        </div>
        {album.kind === "guest" ? (
          <div className={`${albumStyles.guestAction} ${panelStyles.introAction}`}>
            {/* Pytanie jest zwykłym akapitem, nie nagłówkiem: pod `h1` okładki następuje `h2`
                „Miejsca w kolekcji”. */}
            <p className={panelStyles.guestQuestion}>Chcesz dodać tę kolekcję do swoich?</p>
            <SaveIntentLink
              className="button button--primary"
              href={album.signupHref}
              collectionId={collection.id}
            >
              Tak, zakładam konto
            </SaveIntentLink>
            <SaveIntentLink
              className="button button--outline"
              href={album.loginHref}
              collectionId={collection.id}
            >
              Mam konto
            </SaveIntentLink>
            <p className={albumStyles.feedback}>
              Wystarczy e-mail. Wrócisz tutaj, a kolekcja będzie już zapisana.
            </p>
          </div>
        ) : album.kind === "explorer" ? (
          <div className={panelStyles.introAction}>
            <SaveCollectionButton
              collectionId={collection.id}
              initialSaved={album.saved}
              autoSave={!album.saved && query[SAVE_INTENT_PARAM] === SAVE_INTENT_VALUE}
              cleanPath={`/collections/${collection.slug}`}
            />
          </div>
        ) : album.kind === "unavailable" ? (
          <p className={`${albumStyles.feedback} ${panelStyles.introAction}`}>
            Nie udało się sprawdzić, czy ta kolekcja jest zapisana. Odśwież stronę za chwilę.
          </p>
        ) : null}
      </div>
      <EventBars bars={eventBars} heldHref={heldHref} collectionSlug={collection.slug} />
      {/* Karty widzi wyłącznie ich właściciel (PRIV): sekcja jest tylko w widoku odkrywcy i tylko
          gdy ma tu co najmniej jedną kartę. Ten sam warunek ma znak „Karta legendarna” na
          kafelku miejsca (`legendaryPlaceIds`, E6-S4). */}
      {album.kind === "explorer" && album.cards !== null && album.cards.length > 0 ? (
        <section
          className={styles.section}
          aria-labelledby="twoje-karty"
          data-testid="collection-cards"
        >
          <h2 id="twoje-karty">{CARDS_IN_COLLECTION_TEXTS.collectionHeading}</h2>
          <CardsShelf cards={album.cards} headingLevel={3} />
        </section>
      ) : null}
      {collection.kind === "land" && related.length > 0 ? (
        <RelatedCollections collections={related} progress={relatedProgress} />
      ) : null}
      <section className={`${styles.section} ${panelStyles.places}`} aria-labelledby="miejsca">
        <div className={panelStyles.listHead}>
          <h2 id="miejsca">Miejsca w kolekcji</h2>
          {collection.places.length === 0 ? null : (
            <nav className={panelStyles.segment} aria-label="Widok miejsc">
              {(["karty", "mapa"] as const).map((option) => (
                <Link
                  key={option}
                  className={panelStyles.segmentLink}
                  href={albumHref(collection.slug, { stan, widok: option })}
                  // Przełączenie widoku zostawia stronę w miejscu.
                  scroll={false}
                  aria-current={option === widok ? "page" : undefined}
                  aria-describedby={option === "mapa" ? "uwaga-mapa" : undefined}
                >
                  {option === "karty" ? "Karty" : "Mapa"}
                </Link>
              ))}
            </nav>
          )}
        </div>
        {collection.places.length === 0 ? (
          <p>Ta kolekcja nie ma jeszcze miejsc.</p>
        ) : (
          <>
            <p id="uwaga-mapa" className={panelStyles.mapNote}>
              Po włączeniu mapy serwer OpenStreetMap widzi adres IP i oglądany obszar.
            </p>
            {widok === "mapa" ? (
              <div className={panelStyles.mapBlock}>
                <a className={panelStyles.skipLink} href="#lista-miejsc">
                  Pomiń mapę
                </a>
                {shown.length === 0 ? null : (
                  <CollectionMapLoader
                    collectionSlug={collection.slug}
                    bounds={collection.places.map((place) => ({
                      latitude: place.latitude,
                      longitude: place.longitude,
                    }))}
                    places={shown.map((place) => ({
                      id: place.id,
                      name: place.name,
                      address: place.address,
                      position: place.position,
                      latitude: place.latitude,
                      longitude: place.longitude,
                      state: kinds === null ? null : kinds.has(place.id) ? "visited" : "unvisited",
                    }))}
                  />
                )}
                <noscript>
                  {/* Without JavaScript the "loading" line would never go away: hide it. */}
                  <style>{`.${mapStyles.loading}{display:none}`}</style>
                  <p className={panelStyles.empty}>
                    Mapa wymaga JavaScriptu. Miejsca są na liście poniżej.
                  </p>
                </noscript>
              </div>
            ) : null}
            <div id="lista-miejsc" className={panelStyles.layout}>
              <div className={panelStyles.listColumn}>
                {counts === null ? null : (
                  <nav className={panelStyles.chips} aria-label="Filtr miejsc">
                    {STATE_FILTERS.map((filter) => (
                      <Link
                        key={filter}
                        className={panelStyles.chip}
                        href={albumHref(collection.slug, { stan: filter, widok })}
                        // Filtr zmienia tylko listę poniżej: strona zostaje tam, gdzie jest (U-07).
                        scroll={false}
                        aria-current={filter === stan ? "page" : undefined}
                      >
                        {STATE_FILTER_LABELS[filter]}
                        <span className={panelStyles.chipCount}>({counts[filter]})</span>
                      </Link>
                    ))}
                  </nav>
                )}
                {shown.length === 0 ? (
                  <p className={panelStyles.empty}>
                    {stan === "do-odwiedzenia"
                      ? "Komplet: wszystkie miejsca tej kolekcji są w Twoim albumie."
                      : stan === "odwiedzone"
                        ? "Pierwsze miejsce tej kolekcji jeszcze przed Tobą."
                        : "Żadne miejsce nie pasuje do tego filtra."}
                  </p>
                ) : kinds !== null ? (
                  <CollectionPlaces
                    collectionSlug={collection.slug}
                    places={shown.map((place) => ({
                      id: place.id,
                      name: place.name,
                      address: place.address,
                      position: place.position,
                      thumb: place.thumb,
                      closedUntil: closedUntil(place.unavailableUntil, today),
                      kind: kinds.get(place.id) ?? null,
                      legendaryCard: legendaryPlaceIds.has(place.id),
                      eventCard: eventCardPlaceIds.has(place.id),
                    }))}
                  />
                ) : (
                  <ol className={panelStyles.grid}>
                    {shown.map((place) => (
                      <PlaceTile
                        key={place.id}
                        collectionSlug={collection.slug}
                        place={{
                          ...place,
                          closedUntil: closedUntil(place.unavailableUntil, today),
                          legendaryCard: legendaryPlaceIds.has(place.id),
                          eventCard: eventCardPlaceIds.has(place.id),
                        }}
                        state={null}
                      />
                    ))}
                  </ol>
                )}
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
