import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";

import { getRequestActor, logActorFailure, logReadFailure } from "@/app/request-actor";
import { getHomeAlbum } from "@/features/album/application/home-album";
import { listMySavedCollectionSlugs } from "@/features/album/application/saved-collections";
import { HOME_FAVORITES_LIMIT } from "@/features/album/domain/home-album";
import { nextGoalFromLastVisit, type NextGoal } from "@/features/album/domain/next-place";
import { getAlbumDeps } from "@/features/album/infrastructure/album-deps";
import {
  getCollectionBanner,
  getHomeBanner,
  getHomePublicReads,
  getNewDescriptions,
  getPublishedCollection,
  listRecentlyPublishedCollections,
} from "@/features/catalog/application/public-catalog";
import { dailyDiscover } from "@/features/catalog/domain/daily-discover";
import { MAX_COLLECTIONS_PER_LIST } from "@/features/catalog/domain/limits";
import { getCatalogDeps } from "@/features/catalog/infrastructure/catalog-deps";
import type { Actor } from "@/features/identity/domain/actor";
import {
  EXISTING_ACCOUNT_NOTICE,
  FIRST_SIGN_IN_EXISTING_ACCOUNT,
  FIRST_SIGN_IN_PARAM,
  LOGIN_PATH,
  SIGNUP_PATH,
} from "@/features/identity/domain/login-entry";
import { isNewExplorerAccount } from "@/features/identity/domain/role-home";
import { CONTACT_ADDRESSES } from "@/features/legal/domain/legal-pages";
import { JsonLdScript } from "@/lib/seo/json-ld-script";
import { HOME_TITLE, pageOpenGraph, SITE_DESCRIPTION } from "@/lib/seo/page-metadata";
import { homeJsonLd } from "@/lib/seo/structured-data";
import { siteUrl } from "@/lib/site-url";
import { listMyUpcomingEvents } from "@/features/events/application/public-events";
import { homeEventItems } from "@/features/events/domain/event-notice";
import { isEventsAnnounceEnabled } from "@/lib/config/env";
import { getEventsReadDeps } from "@/features/events/infrastructure/events-read-deps";
import { listLatestNews } from "@/features/news/application/public-news";
import { getNewsReadDeps } from "@/features/news/infrastructure/news-read-deps";
import {
  getMyLastVisitedPlaceOfCollection,
  listMyVisitKindsOfCollection,
} from "@/features/visits/application/mark-past-visits";
import { getVisitDeps } from "@/features/visits/infrastructure/visit-deps";
import { getMyProfile } from "@/features/profile/application/profile";
import { getProfileDeps } from "@/features/profile/infrastructure/profile-deps";
import { listOwnCollections } from "@/features/own-collections/application/own-collections";
import { getOwnCollectionsDeps } from "@/features/own-collections/infrastructure/own-collections-deps";
import { warsawToday } from "@/lib/time/warsaw-today";

import { AlbumSummary } from "./home/album-summary";
import { CollectionsToDiscover } from "./home/collections-to-discover";
import { FavoriteCollections, MoreFavoriteCollections } from "./home/favorite-collections";
import { HomeBanner } from "./home/home-banner";
import bannerStyles from "./home/home-banner.module.css";
import { HowItWorks } from "./home/how-it-works";
import { MapExample, mapExampleData } from "./home/map-example";
import { MAP_EXAMPLE } from "./home/map-example-land";
import { RecentVisits } from "./home/recent-visits";
import { UpcomingEvents } from "./home/upcoming-events";
import {
  NewCollectionsSection,
  NewDescriptionsSection,
  NewsHighlights,
  PlaceOfTheDaySection,
  SaveStartedCollection,
} from "./home/return-sections";
import sectionStyles from "./home/home-sections.module.css";
import styles from "./home.module.css";
import { SearchForm } from "./search/search-form";

export const dynamic = "force-dynamic";

// The address without parameters (`?wylogowano=`, `?konto=` and the like show only a message).
export const metadata: Metadata = {
  title: HOME_TITLE,
  alternates: { canonical: "/" },
  ...pageOpenGraph({ title: HOME_TITLE, description: SITE_DESCRIPTION, path: "/" }),
};

// „Aktualności i wydarzenia” na Starcie: dwa–trzy najnowsze wpisy.
const NEWS_ON_HOME = 3;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

// The public part: a guest read, the same for everyone (a curator included). A failure
// leaves the section with a message and the rest of the page whole.
async function loadDiscover() {
  try {
    // All published collections (newest first): the list shows twelve of them, and the button
    // "Pokaż najbliższe" picks the twelve nearest of all, not only of the shown ones.
    return await listRecentlyPublishedCollections(MAX_COLLECTIONS_PER_LIST, getCatalogDeps());
  } catch (error) {
    logReadFailure("Home collections read", error);

    return null;
  }
}

// The cover of a collection with its credit for the banner (public read). No slug, no photo or a
// failed read gives `null`: the banner keeps the calm placeholder and the page stays whole.
async function loadBanner(slug: string | null) {
  if (slug === null) {
    return null;
  }

  try {
    return await getCollectionBanner(slug, getCatalogDeps());
  } catch (error) {
    logReadFailure("Home banner read", error);

    return null;
  }
}

// The banner photo drawn from the pool, a new draw on every request (`connection()` keeps the
// page out of prerendering, so the draw is not frozen at build time). A failed read gives `null`.
async function loadDrawnBanner() {
  await connection();

  try {
    return await getHomeBanner(getCatalogDeps());
  } catch (error) {
    logReadFailure("Home banner pool read", error);

    return null;
  }
}

// The personal part: only for a signed-in explorer. A failure leaves the page without
// the personal sections and is logged by class only.
async function loadAlbum(actor: Actor) {
  try {
    const result = await getHomeAlbum(actor, getAlbumDeps());

    return result.status === "ok" ? result.value : null;
  } catch (error) {
    logReadFailure("Home album read", error);

    return null;
  }
}

// "Powody do powrotu", the public part (guest context, the same for everyone, one transaction):
// the place of the day and the new collections (without the ones the explorer has saved). A failed
// read leaves out both sections, not the page. The personal part comes with the album.
async function loadPublicReads(saved: ReadonlySet<string>) {
  try {
    return await getHomePublicReads(getCatalogDeps(), saved);
  } catch (error) {
    logReadFailure("Home public reads", error);

    return null;
  }
}

// New descriptions (section "Co kryją te miejsca"), a guest read of its own: a failed one leaves out this section only, and the place
// of the day and the new collections stay.
async function loadNewDescriptions(placeOfDayId: string | null) {
  try {
    return await getNewDescriptions(getCatalogDeps(), placeOfDayId);
  } catch (error) {
    logReadFailure("Home new descriptions read", error);

    return null;
  }
}

// The next goal of the banner collection after a visit: the same rule as the place page (the
// nearest place not visited yet), counted from the place of the explorer's last visit in the
// collection. Without a visit in it, or when a read fails, `fallback` (the first unvisited place of
// the list) stays.
async function loadNextGoal(
  actor: Actor,
  collection: Readonly<{ id: string; slug: string }>,
  fallback: NextGoal | null,
) {
  try {
    const last = await getMyLastVisitedPlaceOfCollection(actor, collection.id, getVisitDeps());

    if (last.status !== "ok" || last.value === null) {
      return fallback;
    }

    const [published, kinds] = await Promise.all([
      getPublishedCollection(collection.slug, getCatalogDeps()),
      listMyVisitKindsOfCollection(actor, collection.id, getVisitDeps()),
    ]);

    if (published.status !== "ok" || kinds.status !== "ok") {
      return fallback;
    }

    return nextGoalFromLastVisit(
      published.value.places,
      new Set(kinds.value.map((kind) => kind.placeId)),
      last.value,
      warsawToday(new Date()),
    );
  } catch (error) {
    logReadFailure("Home next goal read", error);

    return fallback;
  }
}

// The announcement of events with a special card (E6-2, E6-Q8 A): only for a signed-in explorer,
// from the collections that account saved, in a read of its own. A failed read leaves the page
// without the section (`null`), like the other personal parts.
async function loadUpcomingEvents(actor: Actor) {
  try {
    const now = new Date();
    const result = await listMyUpcomingEvents(actor, getEventsReadDeps(), now);

    return result.status === "ok"
      ? homeEventItems(result.value, now, isEventsAnnounceEnabled())
      : null;
  } catch (error) {
    logReadFailure("Home events read", error);

    return null;
  }
}

// The land of the example map (public read). Missing, with too few photos or a failed read leaves
// out this section only.
async function loadMapExample() {
  try {
    const result = await getPublishedCollection(MAP_EXAMPLE.slug, getCatalogDeps());

    return result.status === "ok" ? mapExampleData(result.value) : null;
  } catch (error) {
    logReadFailure("Home map example read", error);

    return null;
  }
}

async function loadNews() {
  try {
    return await listLatestNews(NEWS_ON_HOME, getNewsReadDeps());
  } catch (error) {
    logReadFailure("Home news read", error);

    return null;
  }
}

// Slugs of the collections the explorer saved: "Kolekcje do odkrycia" leaves them out, because
// they are already in "Moje kolekcje". A failed read leaves the list whole (an empty set).
async function loadSavedSlugs(actor: Actor): Promise<ReadonlySet<string>> {
  try {
    const result = await listMySavedCollectionSlugs(actor, getAlbumDeps());

    return new Set(result.status === "ok" ? result.value : []);
  } catch (error) {
    logReadFailure("Home saved collections read", error);

    return new Set();
  }
}

// Own collections of the explorer (private, read in the user context like the album). A failed read
// leaves the page without them, the same as the other personal sections.
async function loadOwnCollections(actor: Actor) {
  try {
    const result = await listOwnCollections(actor, getOwnCollectionsDeps());

    return result.status === "ok" ? result.value : [];
  } catch (error) {
    logReadFailure("Home own collections read", error);

    return [];
  }
}

// The first name for the greeting (the same profile read as the profile screen). Without a
// name, or when the read fails, the greeting is said without it; the failure is logged by class.
async function loadFirstName(actor: Actor): Promise<string | null> {
  try {
    const result = await getMyProfile(actor, getProfileDeps());

    return result.status === "ok" ? result.value.firstName : null;
  } catch (error) {
    logReadFailure("Home profile read", error);

    return null;
  }
}

// The home page (E12-1). A guest sees the introduction and the collections to discover; a
// signed-in explorer sees their album first. It reads the session only to choose the
// version; a failed lookup shows the guest version.
export default async function HomePage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const actor = await getRequestActor().catch((error: unknown) => {
    logActorFailure(error);
    return null;
  });
  const signedOut = first(params.wylogowano) === "1";
  // The person declined the terms on the "Zanim zaczniesz" screen (F-K3, E11-Q4 A).
  // `odmowa`: the account never accepted anything and was deleted; `odmowa-konto`: it stayed (it
  // accepted an older version); `odmowa-blad`: the deletion failed, the person is signed out.
  const declineSignal = first(params.wylogowano);
  const termsDeclined = declineSignal === "odmowa";
  const termsDeclinedKept = declineSignal === "odmowa-konto";
  const termsDeclineFailed = declineSignal === "odmowa-blad";
  const signOutFailed = first(params.wylogowanie) === "blad";
  // Only a signal for the message after deleting the account (E9-5).
  const accountDeleted = first(params.konto) === "usuniete";
  // "Załóż konto" with an address that already had an account (said only after the code).
  const existingAccount =
    actor !== null && first(params[FIRST_SIGN_IN_PARAM]) === FIRST_SIGN_IN_EXISTING_ACCOUNT;
  const savedRead = actor === null ? Promise.resolve(null) : loadSavedSlugs(actor);
  // The saved ones are left out of "Nowe kolekcje" (they have their place in "Moje kolekcje").
  const publicRead = savedRead.then((slugs) => loadPublicReads(slugs ?? new Set()));
  const [
    allDiscover,
    album,
    ownCollections,
    firstName,
    saved,
    guestDrawn,
    publicReads,
    newDescriptions,
    news,
    upcomingEvents,
    guestExample,
  ] = await Promise.all([
    loadDiscover(),
    actor === null ? Promise.resolve(null) : loadAlbum(actor),
    actor === null ? Promise.resolve([]) : loadOwnCollections(actor),
    actor === null ? Promise.resolve(null) : loadFirstName(actor),
    savedRead,
    // A guest always gets the draw, so its read starts with the others, not after them.
    actor === null ? loadDrawnBanner() : Promise.resolve(null),
    publicRead,
    // After the public reads: the place of the day is not repeated among the new descriptions.
    publicRead.then((reads) => loadNewDescriptions(reads?.placeOfDay?.id ?? null)),
    loadNews(),
    actor === null ? Promise.resolve(null) : loadUpcomingEvents(actor),
    actor === null ? loadMapExample() : Promise.resolve(null),
  ]);
  // A saved collection is not "to discover": it has its place in "Moje kolekcje". The twelve of
  // the day are picked only after the filter, so the list does not shrink with every save.
  const unsaved =
    allDiscover === null || saved === null
      ? allDiscover
      : allDiscover.filter(({ slug }) => !saved.has(slug));
  // No collection appears twice on the page: "Kolekcje do odkrycia" skips the ones shown in
  // "Nowe kolekcje". When that would leave nothing, the list stays whole.
  const shownAsNew = new Set((publicReads?.newCollections ?? []).map(({ slug }) => slug));
  const lists =
    unsaved === null ? null : dailyDiscover(unsaved, shownAsNew, warsawToday(new Date()));
  const discover = lists?.shown ?? null;
  const allSaved =
    unsaved !== null && allDiscover !== null && allDiscover.length > 0 && unsaved.length === 0;

  // The banner photo. Explorer with a saved collection: its cover. Otherwise (a guest, an explorer
  // without a saved collection) a fixed photo: the cover of the first of "Kolekcje do odkrycia"
  // that has one (the draw from a pool comes later and falls back to this).
  const favorites = album?.favorites ?? [];
  // "Moje kolekcje" holds at most HOME_FAVORITES_LIMIT cards in all: the saved ones come first and
  // the own ones fill what is left; "Wszystkie moje kolekcje" leads to the rest.
  const shownOwnCollections = ownCollections.slice(
    0,
    Math.max(0, HOME_FAVORITES_LIMIT - favorites.length),
  );
  const bannerSlug =
    favorites.length > 0
      ? favorites[0].slug
      : (unsaved?.find(({ cover }) => cover !== null)?.slug ?? null);
  // A guest and an explorer without a saved collection first get a drawn photo from the pool
  // (R3, PR 4); with no photo in the pool (or a failed read) the fixed photo stays as the fallback.
  const drawn =
    actor === null
      ? guestDrawn
      : favorites.length === 0 && album !== null
        ? await loadDrawnBanner()
        : null;
  const banner = drawn ?? (await loadBanner(actor !== null && album === null ? null : bannerSlug));
  // No visit and no saved collection yet: the start page is the big banner with the first step
  // (the album block of zeros and "Moje kolekcje" stay hidden until the first visit or save).
  const newExplorer = album !== null && isNewExplorerAccount(album.summary, ownCollections.length);
  // The next goal of the banner collection: its first unvisited place (no position needed).
  const bannerCollection = favorites[0];
  const firstUnvisited =
    bannerCollection === undefined
      ? null
      : (album?.homeReturn.remaining.find(({ slug }) => slug === bannerCollection.slug)?.next ??
        null);
  // A complete collection has no goal; otherwise the goal follows the last visit in it.
  const nextGoal =
    actor === null ||
    bannerCollection === undefined ||
    (bannerCollection.progress.kind === "progress" &&
      bannerCollection.progress.visited >= bannerCollection.progress.total)
      ? firstUnvisited
      : await loadNextGoal(actor, bannerCollection, firstUnvisited);

  // The example map: for a guest and a new account only, read as a guest. A new account is known
  // only after the album read.
  const mapExample = actor === null ? guestExample : newExplorer ? await loadMapExample() : null;
  // An explorer with a saved collection: on a phone the search stands under "Moje kolekcje"
  // (D-90 pkt 3). The page then has two forms, and CSS hides one of them by the window width.
  const savedExplorer = album !== null && !newExplorer && favorites.length > 0;
  const heroSearch = <SearchForm id="home-search" outlineButton />;
  const placeOfDay = <PlaceOfTheDaySection place={publicReads?.placeOfDay ?? null} />;

  return (
    <div className={`content-width-wide ${styles.page}`}>
      {homeJsonLd(siteUrl()).map((data) => (
        <JsonLdScript key={String(data["@type"])} data={data} />
      ))}
      {accountDeleted ? (
        <p role="status" className={styles.status}>
          Twoje konto zostało usunięte.
        </p>
      ) : null}
      {existingAccount ? (
        <p role="status" className={styles.status}>
          {EXISTING_ACCOUNT_NOTICE}
        </p>
      ) : null}
      {signedOut ? (
        <p role="status" className={styles.status}>
          Wylogowano.
        </p>
      ) : null}
      {termsDeclined ? (
        <p role="status" className={styles.status}>
          Usunęliśmy konto razem z adresem e-mail. Jeśli zmienisz zdanie, konto założysz od nowa.
        </p>
      ) : null}
      {termsDeclinedKept ? (
        <p role="status" className={styles.status}>
          Wylogowano. Konto zostaje i zadziała po akceptacji regulaminu. Chcesz je usunąć? Napisz na{" "}
          <a href={`mailto:${CONTACT_ADDRESSES.privacy}`}>{CONTACT_ADDRESSES.privacy}</a>.
        </p>
      ) : null}
      {termsDeclineFailed ? (
        <p role="status" className={styles.status}>
          Wylogowano, ale nie udało się usunąć konta. Napisz na{" "}
          <a href={`mailto:${CONTACT_ADDRESSES.privacy}`}>{CONTACT_ADDRESSES.privacy}</a>, a
          usuniemy je ręcznie.
        </p>
      ) : null}
      {signOutFailed ? (
        <p role="status" className={styles.status}>
          Nie udało się wylogować. Spróbuj ponownie.
        </p>
      ) : null}
      {actor === null ? (
        <>
          <section aria-labelledby="start-title">
            <HomeBanner cover={banner}>
              <h1 id="start-title">
                Zbuduj własną <em>mapę Polski</em>
              </h1>
              <p className={bannerStyles.lead}>
                89 krain, od Kaszub po Bieszczady. Wybierz swoją, odkrywaj miejsce po miejscu i
                zachowaj ślad po każdej wyprawie.
              </p>
              <div className={bannerStyles.actions}>
                <Link className="button button--primary" href="/search">
                  Znajdź swoją krainę
                </Link>
                <Link
                  className={`button button--outline ${bannerStyles.onPhoto}`}
                  href={SIGNUP_PATH}
                >
                  Załóż konto
                </Link>
              </div>
              <p className={bannerStyles.haveAccount}>
                Masz już konto?{" "}
                <Link className={bannerStyles.haveAccountLink} href={LOGIN_PATH}>
                  Zaloguj się
                </Link>
              </p>
            </HomeBanner>
          </section>
          <div className={styles.guestSearch}>
            <SearchForm id="home-search" outlineButton />
          </div>
          <MapExample data={mapExample} title="Tak rośnie Twoja mapa" />
          <div className={sectionStyles.pair}>
            <HowItWorks />
            {placeOfDay}
          </div>
        </>
      ) : newExplorer ? (
        <>
          <section aria-labelledby="start-title">
            <HomeBanner cover={banner}>
              <p className={bannerStyles.greeting}>
                {firstName === null ? "Dzień dobry" : `Dzień dobry, ${firstName}`}
              </p>
              <h1 id="start-title" className={bannerStyles.narrowTitle}>
                Wybierz swoją pierwszą kolekcję
              </h1>
              <p className={bannerStyles.lead}>
                Zacznij od miejsc, które masz niemal na wyciągnięcie ręki – sprawdź, co kryje się
                tuż obok Ciebie.
              </p>
              <div className={bannerStyles.actions}>
                <Link className="button button--primary" href="#do-odkrycia">
                  Zobacz kolekcje
                </Link>
              </div>
            </HomeBanner>
          </section>
          <div className={styles.guestSearch}>
            <SearchForm id="home-search" outlineButton />
          </div>
          <MapExample data={mapExample} title="Tak będzie rosła Twoja mapa" />
        </>
      ) : (
        <section className={styles.hero} aria-labelledby="start-title">
          <h1 id="start-title">
            {firstName === null ? (
              "Dzień dobry"
            ) : (
              <>
                Dzień dobry, <em>{firstName}</em>
              </>
            )}
          </h1>
          {savedExplorer ? <div className={styles.wideSearch}>{heroSearch}</div> : heroSearch}
        </section>
      )}
      <UpcomingEvents items={upcomingEvents} />
      {album === null || newExplorer ? null : (
        <>
          <FavoriteCollections
            collections={album.favorites}
            banner={favorites.length > 0 ? banner : null}
            fallbackBanner={favorites.length > 0 ? null : banner}
            hasVisits={album.summary.discoveredPlaces > 0}
            hasSaveNudge={album.homeReturn.saveNudge !== null}
            ownCollections={shownOwnCollections}
            nextGoal={nextGoal}
          >
            <MoreFavoriteCollections
              collections={album.favorites}
              ownCollections={shownOwnCollections}
            />
          </FavoriteCollections>
          {savedExplorer ? (
            <div className={styles.phoneSearch}>
              <SearchForm id="home-search-phone" outlineButton />
            </div>
          ) : null}
          <AlbumSummary summary={album.summary} />
        </>
      )}
      {album === null || newExplorer ? null : <SaveStartedCollection value={album.homeReturn} />}
      {album === null ? null : <RecentVisits visits={album.recentVisits} />}
      {/* A guest has it above, next to „Jak to działa”. */}
      {actor === null ? null : placeOfDay}
      <CollectionsToDiscover
        collections={discover}
        nearestPool={lists?.rest ?? null}
        allSaved={allSaved}
      />
      <NewDescriptionsSection places={newDescriptions} />
      <NewCollectionsSection collections={publicReads?.newCollections ?? null} />
      <NewsHighlights cards={news} />
    </div>
  );
}
