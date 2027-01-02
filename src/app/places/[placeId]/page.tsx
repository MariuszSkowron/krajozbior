import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

import { getRequestActor, logReadFailure, loginHref, signupHref } from "@/app/request-actor";
import { CollectionContext } from "@/app/shell/collection-context";
import { VisitMark } from "@/design-system/components/visit-mark";
import { getCollectionProgress } from "@/features/album/application/saved-collections";
import { nextPlaceToVisit } from "@/features/album/domain/next-place";
import { progressCounts } from "@/features/album/domain/progress";
import { getAlbumDeps } from "@/features/album/infrastructure/album-deps";
import type { PublishedPlace } from "@/features/catalog/application/catalog-types";
import {
  getPublishedCollection,
  getPublishedPlace,
} from "@/features/catalog/application/public-catalog";
import {
  metaDescription,
  ogCoverDescription,
  ogDescription,
  ogImageUrl,
} from "@/features/catalog/domain/collection-cover";
import { formatPlaceAddress } from "@/features/catalog/domain/place-address";
import { closedUntil } from "@/features/catalog/domain/place-availability";
import { getCatalogDeps } from "@/features/catalog/infrastructure/catalog-deps";
import {
  LINK_REPORT_PROBLEM,
  REPORT_CONTENT_HINT,
  REPORT_PROBLEM_HINT,
} from "@/features/reports/domain/report-texts";
import {
  getMyVisitOfPlace,
  listMyVisitKindsOfCollection,
} from "@/features/visits/application/mark-past-visits";
import { pastVisitBadgeText, visitedBadgeText } from "@/features/visits/domain/past-visit-form";
import { formatPastVisitDate } from "@/features/visits/domain/past-visit-request";
import { getVisitDeps } from "@/features/visits/infrastructure/visit-deps";
import { isWantedPlace } from "@/features/want-to-see/application/want-to-see";
import { getWantToSeeDeps } from "@/features/want-to-see/infrastructure/want-to-see-deps";
import { listMyHeldEventIds } from "@/features/cards/application/cards";
import { MY_CARDS_PATH } from "@/features/cards/domain/stash-texts";
import { getCardsDeps } from "@/features/cards/infrastructure/cards-deps";
import type { Actor } from "@/features/identity/domain/actor";
import { getPlaceEvents } from "@/features/events/application/public-events";
import {
  placeEventNotice,
  type EventAudience,
  type NoCardEvent,
  type PlaceEventNotice,
} from "@/features/events/domain/event-notice";
import { getEventsReadDeps } from "@/features/events/infrastructure/events-read-deps";
import { isEventsAnnounceEnabled, isPlaceReportsEnabled } from "@/lib/config/env";
import { JsonLdScript } from "@/lib/seo/json-ld-script";
import { pageOpenGraph, photoPreviewImage, SITE_DESCRIPTION } from "@/lib/seo/page-metadata";
import { placeJsonLd } from "@/lib/seo/structured-data";
import { siteUrl } from "@/lib/site-url";
import { warsawToday } from "@/lib/time/warsaw-today";

import { EventBars, EventPlaceExcluded } from "../../event-notice/event-bar";
import albumStyles from "../../my/collections/collections.module.css";
import { ReportContentLink } from "../../report-content-link";
import { PlaceAccessNotice } from "./place-access-notice";
import { PlaceDescription } from "./place-description";
import { PlaceDirections } from "./place-directions";
import { PlaceUnavailableNotice } from "./place-unavailable-notice";
import { splitPlaceCollections } from "./collection-groups";
import { PlaceCollections, type CollectionVisitProgress } from "./place-collections";
import {
  PLACE_CHECK_PARAM,
  PLACE_COLLECTION_PARAM,
  contextSlug,
  inCollection,
  pickContextCollection,
  wantsImmediateCheck,
} from "./place-context";
import styles from "./place-page.module.css";
import { PlacePhoto } from "./place-photo";
import { PlaceSources } from "./place-sources";
import { HiddenWhileRefreshing } from "./stale-collections";
import reportStyles from "./report-link.module.css";
import { VisitConfirmation, type AfterVisit } from "./visit-confirmation";

// Same rules as the collection page: dynamic, never in a shared cache (the
// visit state of a signed-in explorer must not reach anyone else).
export const dynamic = "force-dynamic";

type Params = Promise<{ placeId: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const load = cache(async (placeId: string) => {
  try {
    return await getPublishedPlace(placeId, getCatalogDeps());
  } catch (error) {
    logReadFailure("Public place read", error);

    return { status: "failed" } as const;
  }
});

// What the page adds for the visitor: a guest is sent to sign in and back here,
// an explorer gets the visit button (or the note that the place is visited). A
// failure leaves the public page whole, without the personal part. `returnPath` is the address of
// this page (with the collection of the visitor) to come back to after signing in.
async function loadVisit(
  place: PublishedPlace,
  returnPath: string,
  fromCollection: string | undefined,
) {
  const placeId = place.id;
  const collectionIds = place.collections.map((collection) => collection.id);

  try {
    const actor = await getRequestActor();

    if (actor === null) {
      return {
        kind: "guest",
        loginHref: loginHref(returnPath),
        signupHref: signupHref(returnPath),
      } as const;
    }

    const state = await getMyVisitOfPlace(actor, placeId, getVisitDeps());

    if (state.status !== "ok") {
      return { kind: "none" } as const;
    }

    // A failed read of the list hides only the list button (wanted: null); the
    // visit button of the main function stays.
    let wanted: boolean | null = null;

    try {
      const answer = await isWantedPlace(actor, placeId, getWantToSeeDeps());

      wanted = answer.status === "ok" ? answer.value.wanted : null;
    } catch (error) {
      logReadFailure("Place want-to-see read", error);
    }

    // On-site beats past (D-10): a visit confirmed on site is "Odwiedzone"; with only a
    // visit from the past the confirm button stays and the page says when it was.
    const { past } = state.value;

    // The explorer's progress in each collection of the place (usually 1-3); a failed read hides
    // only the progress of that card.
    const progress = new Map<string, CollectionVisitProgress>();
    // Collections the explorer saved: they get the "co dalej" block after a visit.
    const savedIds = new Set<string>();
    // Whether every collection was read: without that "none is saved" cannot be said.
    let allRead = true;

    await Promise.all(
      collectionIds.map(async (collectionId) => {
        try {
          const answer = await getCollectionProgress(actor, collectionId, getAlbumDeps());

          if (answer.status === "ok" && answer.value.saved) {
            savedIds.add(collectionId);
          }

          if (answer.status === "ok" && answer.value.progress.kind === "progress") {
            progress.set(collectionId, progressCounts(answer.value.progress));
          }

          allRead &&= answer.status === "ok";
        } catch (error) {
          allRead = false;
          logReadFailure("Place collection progress read", error);
        }
      }),
    );

    // After a visit on site: what is left in each collection and the next place of it (the
    // nearest one not visited yet, counted from this place). A failed read leaves out only that line.
    const summary: AfterVisit[] = [];

    // Wizyta z przeszłości też pokazuje „Co dalej” (liczy się jak na miejscu, D-10).
    if (state.value.onSite || past !== null) {
      // „Twoje kolekcje z tym miejscem” to kolekcje zapisane; pozostałe stoją w „Kolekcje
      // z tym miejscem” (z postępem), więc ta sama kolekcja nie występuje na stronie dwa razy.
      // Bez żadnej zapisanej kolekcji, ale z kolekcją w adresie (sprawdzoną: należy do miejsca),
      // kolejny cel pokazuje właśnie ona, z przyciskiem zapisu.
      const { yours } = splitPlaceCollections(place.collections, savedIds);
      const offered =
        yours.length === 0 && allRead
          ? place.collections.find(({ slug }) => slug === fromCollection)
          : undefined;

      await Promise.all(
        (offered === undefined ? yours : [offered]).map(async (collection) => {
          let counts = progress.get(collection.id);
          let next: AfterVisit["next"] = null;

          try {
            const [published, kinds] = await Promise.all([
              getPublishedCollection(collection.slug, getCatalogDeps()),
              listMyVisitKindsOfCollection(actor, collection.id, getVisitDeps()),
            ]);

            if (published.status === "ok" && kinds.status === "ok") {
              const visitedIds = new Set(kinds.value.map((kind) => kind.placeId));

              next = nextPlaceToVisit(
                published.value.places,
                visitedIds,
                place,
                warsawToday(new Date()),
              );
              counts ??= {
                visited: published.value.places.filter((p) => visitedIds.has(p.id)).length,
                total: published.value.places.length,
              };
            }
          } catch (error) {
            logReadFailure("Place next-place read", error);
          }

          if (counts !== undefined) {
            summary.push({
              slug: collection.slug,
              title: collection.title,
              ...counts,
              next,
              ...(offered === undefined ? {} : { saveId: collection.id }),
            });
          }
        }),
      );
      summary.sort((a, b) => a.title.localeCompare(b.title, "pl"));
    }

    return {
      kind: "explorer",
      actor,
      progress,
      savedSlugs: new Set(
        place.collections.filter(({ id }) => savedIds.has(id)).map(({ slug }) => slug),
      ),
      summary,
      visited: state.value.onSite,
      // "Odwiedzone · 28 listopada 2026" (the first visit on site), or null without one.
      visitedBadge: state.value.onSiteAt ? visitedBadgeText(state.value.onSiteAt) : null,
      past:
        past === null
          ? null
          : pastVisitBadgeText(formatPastVisitDate(past.precision, past.visitedOn)),
      wanted,
    } as const;
  } catch (error) {
    logReadFailure("Place visit read", error);

    return { kind: "unavailable" } as const;
  }
}

// What the page says about events with a special card (E6-2): a public read in the guest context.
// A marked place has no bar; a failed read leaves the page without the part. The read is started
// before the visit is read (the two do not depend on each other); only the choice of the sentences
// needs the audience, which comes from the visit. The promise never rejects.
function startEventsRead(placeId: string) {
  return getPlaceEvents(placeId, getEventsReadDeps()).catch((error: unknown) => {
    logReadFailure("Place events read", error);

    return null;
  });
}

async function loadEventNotice(
  eventsRead: ReturnType<typeof startEventsRead>,
  audience: EventAudience,
  unavailableUntil: string | null,
  actor: Actor | null,
): Promise<PlaceEventNotice> {
  const view = await eventsRead;
  const now = new Date();

  if (view === null) {
    return { kind: "none" };
  }

  const today = warsawToday(now);
  const place = {
    ...view,
    closedUntil: closedUntil(unavailableUntil, today),
    // The closures of the places that give the card are counted like on the collection page.
    others: view.others.map((other) => ({
      ...other,
      cardPlaces: other.cardPlaces.map(({ id, name, unavailableUntil: until }) => ({
        id,
        name,
        closedUntil: closedUntil(until, today),
      })),
    })),
  };
  const context = { now, announceEnabled: isEventsAnnounceEnabled(), audience };
  const notice = placeEventNotice(place, context);

  if (notice.kind === "none" || actor === null || !context.announceEnabled) {
    return notice;
  }

  // The state of the owner (P-2; class PRIV): asked only about the events shown (at most
  // `EVENT_BARS_LIMIT` bars, or the one event a marked place says more about, R13, R14), then the
  // notice is built again with it. A failed read leaves it as for a person without the card (R8).
  const shown =
    notice.kind === "bars"
      ? notice.bars.filter((bar) => !bar.cancelled).map((bar) => bar.id)
      : notice.followUp === null
        ? []
        : [notice.followUp.eventId];

  if (shown.length === 0) {
    return notice;
  }

  try {
    const answer = await listMyHeldEventIds(actor, shown, getCardsDeps());

    return answer.status === "ok" && answer.value.size > 0
      ? placeEventNotice({ ...place, held: answer.value }, context)
      : notice;
  } catch (error) {
    logReadFailure("Place held events read", error);

    return notice;
  }
}

/** The description of a preview is at most this long (summary together with the credit of the photo). */
const OG_TOTAL_MAX = 200;
const PLACE_CREDIT_WORDS = { prefix: "Fot. ", bare: "Zdjęcie" } as const;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const result = await load((await params).placeId);

  if (result.status !== "ok") {
    return {};
  }

  const place = result.value;
  const title = `${place.name} — Krajozbiór`;
  // The address without `?kolekcja=` and `?sprawdz=`: the same place under one address.
  const path = `/places/${place.id}`;
  // The description of the page is the description of the place, not the slogan of the site
  // (every place would show the same text in a search result); a place without one keeps the
  // slogan from `layout.tsx`.
  const summary = metaDescription(place.description);
  const withSummary = summary === "" ? {} : { description: summary };
  const alternates = { canonical: path };
  const cover = place.cover;
  const image = ogImageUrl(process.env.BETTER_AUTH_URL, cover);

  if (cover === null || image === null) {
    // No photo (or no known public address): the default image of the site.
    return {
      title,
      ...withSummary,
      alternates,
      ...pageOpenGraph({ title, description: summary === "" ? SITE_DESCRIPTION : summary, path }),
    };
  }

  // The preview carries the credit of the photo (a licence of the CC family requires the author),
  // as on the page of a collection: the description is shortened so the credit stays whole.
  const description = ogDescription(
    place.description,
    ogCoverDescription(cover, PLACE_CREDIT_WORDS),
    OG_TOTAL_MAX,
  );

  return {
    title,
    ...withSummary,
    alternates,
    ...pageOpenGraph({
      title,
      description,
      path,
      image: photoPreviewImage(image, cover.altText),
    }),
  };
}

export default async function PlacePage({
  params,
  searchParams = Promise.resolve({}),
}: {
  params: Params;
  searchParams?: SearchParams;
}) {
  const result = await load((await params).placeId);
  const query = await searchParams;

  if (result.status === "not_found") {
    notFound();
  }

  if (result.status === "failed") {
    // Handled by error.tsx next to this page: a server error with a Polish message.
    throw new Error("Public place read failed");
  }

  const place = result.value;
  const eventsRead = startEventsRead(place.id);
  // The collection named in the address, only when it is one of this place: the raw value of the
  // parameter is never written into a link.
  const fromSlug = contextSlug(query[PLACE_COLLECTION_PARAM]);
  const fromCollection = place.collections.find(({ slug }) => slug === fromSlug)?.slug;
  const visit = await loadVisit(
    place,
    inCollection(`/places/${place.id}`, fromCollection),
    fromCollection,
  );
  const eventNotice = await loadEventNotice(
    eventsRead,
    visit.kind === "guest" ? "guest" : visit.kind === "explorer" ? "signed_in" : "unknown",
    place.unavailableUntil,
    visit.kind === "explorer" ? visit.actor : null,
  );
  // The collection the explorer came from (the banner of the start page) names the place number in
  // the head: "Miejsce 1 z 13 · …"; without a known one, the first (alphabetically).
  const first = pickContextCollection(place.collections, query[PLACE_COLLECTION_PARAM]);
  // After a visit the saved collections are in "Twoje kolekcje z tym miejscem" (with progress and
  // the next goal; with none saved, the collection the explorer came from stands there instead);
  // "Kolekcje z tym miejscem" keeps the rest, so no collection stands there twice.
  const inYours =
    visit.kind === "explorer" ? new Set(visit.summary.map(({ slug }) => slug)) : new Set<string>();
  const listedCollections = place.collections.filter(({ slug }) => !inYours.has(slug));
  // Bez listy kolekcji blok nie ma nazwy (stoją w nim tylko odnośniki zgłoszeń), więc to zwykły
  // `div`: czytnik ekranu nie ogłasza pustego regionu.
  const CollectionsWrapper = listedCollections.length === 0 ? "div" : "section";
  // A past visit counts as visited (D-10, same as the progress and the collection page).
  const photoState =
    visit.kind === "explorer"
      ? visit.visited
        ? "visited"
        : visit.past === null
          ? "undiscovered"
          : "past"
      : undefined;

  // „Moje kolekcje” w menu świeci tylko, gdy miejsce otwarto z zapisanej kolekcji (`?kolekcja=`).
  const fromSavedCollection =
    visit.kind === "explorer" &&
    fromCollection !== undefined &&
    visit.savedSlugs.has(fromCollection);

  return (
    <div className={`content-width-wide ${styles.page}`}>
      <JsonLdScript data={placeJsonLd(place, siteUrl(), process.env.BETTER_AUTH_URL)} />
      <CollectionContext active={fromSavedCollection} />
      <div className={styles.top}>
        <header className={styles.head}>
          {first === undefined ? null : (
            <p className={styles.number}>
              Miejsce {first.position} z {first.placeCount} ·{" "}
              <Link href={`/collections/${first.slug}`}>{first.title}</Link>
            </p>
          )}
          <h1 className={styles.title}>{place.name}</h1>
          {/* Bez zdjęcia znacznik wizyty na miejscu stoi pod tytułem (ze zdjęciem: na nim). */}
          {place.cover === null && visit.kind === "explorer" && visit.visitedBadge !== null ? (
            <p className={styles.visitedBadge} data-state="visited">
              <VisitMark>{visit.visitedBadge}</VisitMark>
            </p>
          ) : null}
          <p className={styles.curator}>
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
              <path d="M12 3l8 3v6c0 4.5-3.2 7.6-8 9-4.8-1.4-8-4.5-8-9V6z" />
            </svg>
            Kurator: {place.organization.name}
          </p>
        </header>
        {place.cover === null ? null : (
          <div className={styles.photo}>
            <PlacePhoto
              cover={place.cover}
              placeName={place.name}
              state={photoState}
              stateText={
                visit.kind !== "explorer"
                  ? undefined
                  : ((photoState === "visited" ? visit.visitedBadge : visit.past) ?? undefined)
              }
            />
          </div>
        )}
        <div className={styles.rest}>
          <PlaceUnavailableNotice
            until={place.unavailableUntil}
            reason={place.unavailableReason}
            message={place.unavailableMessage}
            today={warsawToday(new Date())}
          />
          {eventNotice.kind === "bars" ? (
            <EventBars bars={eventNotice.bars} heldHref={MY_CARDS_PATH} />
          ) : null}
          {eventNotice.kind === "excluded" ? (
            <EventPlaceExcluded sentence={eventNotice.sentence} followUp={eventNotice.followUp} />
          ) : null}
          <VisitSection
            place={place}
            visit={visit}
            checkNow={wantsImmediateCheck(query[PLACE_CHECK_PARAM])}
            noCardEvent={eventNotice.kind === "none" ? null : eventNotice.noCard}
            collectionSlug={fromCollection}
          />
          <div>
            <dl className={styles.facts}>
              {place.address === "" ? null : (
                <div className={styles.fact}>
                  <dt>Adres</dt>
                  <dd>{formatPlaceAddress(place.address)}</dd>
                </div>
              )}
              <PlaceAccessNotice restriction={place.accessRestriction} />
              <PlaceDirections place={place} />
              {place.accessInfo === "" ? null : (
                <div className={styles.fact}>
                  <dt>Dostęp</dt>
                  <dd>{place.accessInfo}</dd>
                </div>
              )}
              {place.description === "" ? null : (
                <div className={styles.fact}>
                  <dt>Opis</dt>
                  <dd>
                    <PlaceDescription
                      description={place.description}
                      references={place.descriptionReferences}
                    />
                  </dd>
                </div>
              )}
            </dl>
            <PlaceSources source={place.source} />
          </div>
        </div>
      </div>
      <CollectionsWrapper
        className={styles.collections}
        aria-labelledby={listedCollections.length === 0 ? undefined : "kolekcje"}
      >
        {listedCollections.length === 0 ? null : (
          <HiddenWhileRefreshing className={styles.collectionsGroup}>
            <h2 id="kolekcje">Kolekcje z tym miejscem</h2>
            <PlaceCollections
              collections={listedCollections}
              progress={visit.kind === "explorer" ? visit.progress : new Map()}
            />
          </HiddenWhileRefreshing>
        )}
        {/* P4b: zgłoszenie problemu z miejscem; bez przełącznika odnośnika nie ma. Gość trafia
            na stronę zgłoszenia, która odsyła go do logowania i z powrotem. Oba odnośniki stoją
            w jednej grupie, każdy z jednym zdaniem o tym, do kogo trafia. */}
        <div className={reportStyles.group}>
          {isPlaceReportsEnabled() ? (
            <div className={reportStyles.item}>
              <p className={reportStyles.hint}>{REPORT_PROBLEM_HINT}</p>
              <p className={reportStyles.report}>
                <Link href={inCollection(`/places/${place.id}/report`, fromCollection)}>
                  {LINK_REPORT_PROBLEM}
                </Link>
              </p>
            </div>
          ) : null}
          <div className={reportStyles.item}>
            {isPlaceReportsEnabled() ? (
              <p className={reportStyles.hint}>{REPORT_CONTENT_HINT}</p>
            ) : null}
            <p className={reportStyles.report}>
              <ReportContentLink path={`/places/${place.id}`} title={place.name} />
            </p>
          </div>
        </div>
      </CollectionsWrapper>
    </div>
  );
}

function VisitSection({
  place,
  visit,
  checkNow,
  noCardEvent,
  collectionSlug,
}: {
  place: PublishedPlace;
  visit: Awaited<ReturnType<typeof loadVisit>>;
  checkNow: boolean;
  noCardEvent: NoCardEvent | null;
  collectionSlug: string | undefined;
}) {
  return (
    <section className={styles.visit} aria-labelledby="wizyta">
      <h2 id="wizyta" className={styles.visuallyHidden}>
        Wizyta
      </h2>
      {visit.kind === "guest" ? (
        <div className={albumStyles.guestAction}>
          <Link className="button button--primary" href={visit.signupHref}>
            Załóż konto
          </Link>
          <Link className="button button--outline" href={visit.loginHref}>
            Zaloguj się
          </Link>
          <p className={albumStyles.feedback}>
            Z kontem potwierdzisz tu wizytę albo zaznaczysz wcześniejszą — miejsce trafi do Twojego
            albumu. Wrócisz na tę stronę.
          </p>
        </div>
      ) : visit.kind === "explorer" ? (
        // One component for every state of the explorer's visit: it stays mounted when the page
        // is read again after a saved visit, so the message with the focus is not lost.
        <VisitConfirmation
          key={place.id}
          placeId={place.id}
          placeName={place.name}
          initialWanted={visit.wanted}
          past={visit.past}
          visited={visit.visited}
          summary={visit.summary}
          showPastMark={place.cover === null}
          radiusM={place.visitRadiusM}
          checkNow={checkNow}
          closedUntil={closedUntil(place.unavailableUntil, warsawToday(new Date()))}
          noCardEvent={noCardEvent}
          collectionSlug={collectionSlug}
        />
      ) : visit.kind === "unavailable" ? (
        <p className={albumStyles.feedback}>
          Nie udało się sprawdzić Twojej wizyty. Odśwież stronę za chwilę.
        </p>
      ) : null}
    </section>
  );
}
