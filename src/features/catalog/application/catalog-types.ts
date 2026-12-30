import type { ActionRateLimiter } from "@/features/identity/domain/action-rate-limit";
import type { Actor } from "@/features/identity/domain/actor";
import type { TransactionContext } from "@/lib/db/user-context";

import type {
  CollectionInput,
  CollectionKind,
  CollectionStatus,
  Region,
} from "../domain/collection";
import type { DescriptionReference } from "../domain/description-reference";
import type { NearbyCandidate } from "../domain/nearby";
import type { AccessRestriction, EventExclusion, PlaceInput } from "../domain/place";
import type { UnavailabilityChange, UnavailableReason } from "../domain/place-availability";
import type { SearchWord } from "../domain/search";
import type { SuggestionEntry } from "../domain/search-suggestion";

// What a curator sees of a collection and a place of the own organization.
export type CollectionRow = Readonly<{
  id: string;
  slug: string;
  organizationId: string;
  title: string;
  summary: string;
  region: Region;
  /** Extra voivodeships (0-3) in the order of REGIONS; set by the import file, read only in the panel. */
  extraRegions: readonly Region[];
  /** Land or theme collection; set by the import file, read only in the panel. */
  kind: CollectionKind;
  status: CollectionStatus;
  firstPublishedAt: Date | null;
  version: number;
}>;

export type PlaceRow = Readonly<
  PlaceInput & {
    id: string;
    organizationId: string;
    version: number;
    /** E6-P1: a stored place always has the mark (`none` by default). */
    eventExclusion: EventExclusion;
    /** Temporary closure: the three fields are all empty or all set (see `place-availability`). */
    unavailableUntil: string | null;
    unavailableReason: UnavailableReason | null;
    unavailableMessage: string | null;
    /** The day (in Poland) the closure was set; shown in the panel only, never to explorers. */
    unavailableSetOn: string | null;
    /** Sources of the description (D-79), in the order of importance; `[]` when none. */
    descriptionReferences: readonly DescriptionReference[];
  }
>;

// Panel read models (PR3): a list row, and an editor with the places in order.
export type CuratorCollectionSummary = Readonly<{
  id: string;
  title: string;
  region: Region;
  status: CollectionStatus;
  placeCount: number;
  /** How many explorers saved the collection: a bare number, never who (private data). */
  saveCount: number;
  updatedAt: Date;
}>;

export type CuratorPlaceItem = Readonly<PlaceRow & { position: number }>;

export type CuratorOwnPlace = Readonly<{ id: string; name: string; address: string }>;

/** A ready, visible photo of a place of the collection that may become its cover (E4-3). */
export type CoverCandidate = Readonly<{
  photoId: string;
  placeId: string;
  placeName: string;
  altText: string;
  width: number;
  height: number;
}>;

export type CuratorCollectionDetail = Readonly<{
  collection: CollectionRow;
  /** The chosen cover photo, or `null` (the card shows the placeholder, docs#39 AC2). */
  coverPlacePhotoId: string | null;
  /** Photos the curator can choose from: ready, not hidden, of places in this collection. */
  coverCandidates: readonly CoverCandidate[];
  /**
   * The photo the public page shows for "Automatycznie" (the guest's rule: ready and not hidden);
   * `null` when there is none. A collection that is not published has no public page, so the
   * database cannot tell the curator which photos are hidden: its first candidate is shown.
   */
  autoCoverPhotoId: string | null;
  places: readonly CuratorPlaceItem[];
  /** Places of the same organization that are not in this collection yet. */
  otherPlaces: readonly CuratorOwnPlace[];
}>;

// What a guest sees: public content only, no organization id, no version.
export type PublishedPlaceSummary = Readonly<{
  id: string;
  name: string;
  address: string;
  position: number;
  /** Public, like on the place page; the collection map puts the marker here (E12-5). */
  latitude: number;
  longitude: number;
  /** The first public photo of the place (as on the place page): a thumbnail on the card, or `null`. */
  thumb: PlaceThumb | null;
  /** Last day of a temporary closure ("YYYY-MM-DD"), or `null`; compare with today in Poland. */
  unavailableUntil: string | null;
}>;

/** What a card of a place needs to show its photo: id and size (public fields). */
export type PlaceThumb = Readonly<{
  photoId: string;
  width: number;
  height: number;
}>;

export type PublishedCollection = Readonly<{
  id: string;
  slug: string;
  title: string;
  summary: string;
  region: Region;
  extraRegions: readonly Region[];
  /** Land (`land`) or a smaller collection with one theme or story (`theme`). */
  kind: CollectionKind;
  organization: Readonly<{ name: string; slug: string }>;
  places: readonly PublishedPlaceSummary[];
  /** How many places the collection has now (the same places as `places`). */
  placeCount: number;
  /**
   * The latest of: a change of the collection, a place added to it, a change of any of its
   * places. Removing a place does not move it (no trace is kept without a migration, D-E12-2).
   */
  contentUpdatedAt: Date;
  /**
   * The cover photo with what its credit needs (E4-3) and the place it shows (the short credit
   * links to it, D-58), or `null` (no cover chosen).
   */
  cover: CollectionBanner | null;
}>;

/** A recently published collection with its publication date ("Nowe kolekcje" on the home page). */
export type NewCollection = RecentCollection & Readonly<{ firstPublishedAt: Date }>;

/**
 * "Miejsce dnia" (home page): a public place with a photo and a description, public fields only,
 * with the first public collection (by title) it lies in.
 */
export type PlaceOfTheDay = Readonly<{
  id: string;
  name: string;
  description: string;
  collection: Readonly<{ slug: string; title: string }>;
  photo: Readonly<{ photoId: string; width: number; height: number; altText: string }>;
}>;

/** The cover of a collection with the place it shows (the banner of the home page). */
export type CollectionBanner = PlaceCover & Readonly<{ placeId: string; placeName: string }>;

/** A place of the home banner pool with its photo (`qid`: the key of the pool entry). */
export type HomeBannerCandidate = CollectionBanner & Readonly<{ qid: string }>;

/** The drawn banner of a guest: the photo with its credit and the crop of the pool entry. */
export type HomeBannerPick = CollectionBanner &
  Readonly<{ focus: Readonly<{ wide: string; narrow: string }> }>;

/** The cover on a card: a small photo of the collection, public fields only (E4-3). */
export type CollectionCover = Readonly<{
  photoId: string;
  width: number;
  height: number;
  altText: string;
}>;

// One address of the sitemap (SEO PR-A): the identifier of a public page and when it changed.
// `regions`: the main region and the extra ones, so the sitemap lists only regions with a collection.
export type SitemapCollection = Readonly<{
  slug: string;
  updatedAt: Date;
  regions: readonly Region[];
}>;
export type SitemapPlace = Readonly<{ id: string; updatedAt: Date }>;

// One card of "Kolekcje do odkrycia" on the home page: public fields only.
export type RecentCollection = Readonly<{
  id: string;
  slug: string;
  title: string;
  region: Region;
  extraRegions: readonly Region[];
  /** `land` or `theme`: the list of all collections shows the two kinds apart. */
  kind: CollectionKind;
  organization: Readonly<{ name: string }>;
  placeCount: number;
  /** The cover photo (E4-3); `null` keeps the placeholder background of the card. */
  cover: CollectionCover | null;
}>;

/**
 * A published collection of the other kind (a theme collection for a land and the other way
 * round) that shares places with a collection: the fields of a card plus the number of common
 * places. Public fields only.
 */
export type RelatedCollection = Readonly<{
  id: string;
  slug: string;
  title: string;
  region: Region;
  extraRegions: readonly Region[];
  placeCount: number;
  cover: CollectionCover | null;
  /** How many places this collection has in common with the collection asked about. */
  sharedPlaces: number;
  /** Distinct places of the asked collection lying in any of the listed related collections. */
  placesInRelated: number;
}>;

// One place found by the public search: the first public collection (alphabetically) it lies in.
export type SearchPlaceHit = Readonly<{
  id: string;
  name: string;
  address: string;
  collection: Readonly<{ slug: string; title: string }>;
}>;

// What the repository gets of a parsed phrase (E12-2): the words with their `like` patterns,
// the whole phrase as a normalised text and the region filter of the form.
export type SearchCriteria = Readonly<{
  words: readonly SearchWord[];
  normalized: string;
  region: Region | null;
}>;

/**
 * Results in the order of relevance (best first). The top score of a part is the score of its
 * first row, `null` for no rows: the page uses it to choose the part shown first.
 */
export type SearchRows = Readonly<{
  collections: readonly RecentCollection[];
  places: readonly SearchPlaceHit[];
  collectionsTopScore: number | null;
  placesTopScore: number | null;
}>;

/**
 * A published collection holding the place, as the card "Kolekcje z tym miejscem" needs it
 * (D-57, Q8): public fields only. `position` is the number of this place in the collection.
 */
export type PlaceCollection = Readonly<{
  id: string;
  slug: string;
  title: string;
  region: Region;
  extraRegions: readonly Region[];
  position: number;
  placeCount: number;
  contentUpdatedAt: Date;
  /** The chosen cover, else the first photo of the collection's places; `null` keeps the placeholder. */
  cover: CollectionCover | null;
}>;

export type PublishedPlace = Readonly<{
  id: string;
  name: string;
  description: string;
  address: string;
  accessInfo: string;
  /** E1-S11: `none` or why the grounds should not be entered (private, fenced, ruin). */
  accessRestriction: AccessRestriction;
  /** Temporary closure (all three empty or all set); compare the day with today in Poland. */
  unavailableUntil: string | null;
  unavailableReason: UnavailableReason | null;
  unavailableMessage: string | null;
  latitude: number;
  longitude: number;
  visitRadiusM: number;
  organization: Readonly<{ name: string; slug: string }>;
  collections: readonly PlaceCollection[];
  /** Only a place made from a loaded file has one (`place_sources`); other places keep `null`. */
  source: PublishedPlaceSource | null;
  /** Sources of the description (D-79), in the order of importance; `[]` when none. */
  descriptionReferences: readonly DescriptionReference[];
  /** The first public photo of the place (D-E4-7) with what its credit needs, or `null`. */
  cover: PlaceCover | null;
}>;

/** A public photo of a place, as the place page shows it: size of the file and the credit. */
export type PlaceCover = Readonly<{
  photoId: string;
  width: number;
  height: number;
  altText: string;
  title: string | null;
  authorText: string;
  authorUrl: string | null;
  sourceUrl: string | null;
  sourceKind: "own" | "third_party" | "commons_import";
  licenseCode: string;
  licenseUrl: string | null;
  licenseLabel: string;
}>;

export type PublishedPlaceSource = Readonly<{
  /** "Label (licence); …": the signature of the data the place was made from. */
  attribution: string;
  /** Article in the Polish Wikipedia, when the place has one. */
  wikipediaUrl: string | null;
  /** Element of Wikidata (`Q123`), when the place has one. */
  wikidataQid: string | null;
}>;

export type CollectionChanges = Partial<CollectionInput>;

// All database access of the catalog. Every method runs inside the context the
// use case opened (user or guest), so the row policies decide what it sees.
export interface CatalogRepository {
  /** Ids of approved organizations of which the actor is a member (full_edit). */
  permittedOrganizationIds(tx: TransactionContext): Promise<readonly string[]>;
  findEditableCollection(
    tx: TransactionContext,
    id: string,
    options?: { lock?: boolean },
  ): Promise<CollectionRow | null>;
  /** `null` when the slug is taken: the caller draws another suffix. */
  insertCollection(
    tx: TransactionContext,
    values: CollectionInput & { organizationId: string; slug: string },
  ): Promise<CollectionRow | null>;
  /** `null` when no row has this id and version (or the row is not the actor's). */
  updateCollection(
    tx: TransactionContext,
    id: string,
    version: number,
    values: CollectionInput,
  ): Promise<CollectionRow | null>;
  /**
   * Sets the extra voivodeships (the import file). The main one is dropped from the list in the
   * statement itself; `version` and `updated_at` stay (not content). `false` when no row of the
   * actor has this id.
   */
  setExtraRegions(tx: TransactionContext, id: string, regions: readonly Region[]): Promise<boolean>;
  /**
   * Sets the kind (land or theme; the import file). `version` and `updated_at` stay (an order
   * of the catalog, not content). `false` when no row of the actor has this id.
   */
  setKind(tx: TransactionContext, id: string, kind: CollectionKind): Promise<boolean>;
  setCollectionStatus(
    tx: TransactionContext,
    id: string,
    version: number,
    status: CollectionStatus,
  ): Promise<CollectionRow | null>;
  /**
   * First publication of a never published collection (D-27): sets the status
   * and the address in one statement. `null` as for `updateCollection`;
   * `"slug_taken"` when the address is taken (the caller draws another suffix).
   * The transaction stays usable after `"slug_taken"`.
   */
  publishFirstTime(
    tx: TransactionContext,
    id: string,
    version: number,
    slug: string,
  ): Promise<CollectionRow | null | "slug_taken">;
  deleteCollection(tx: TransactionContext, id: string): Promise<boolean>;
  /** The cover photo id of an editable collection (`null`: none). */
  findCollectionCoverId(tx: TransactionContext, collectionId: string): Promise<string | null>;
  /** Ready, not hidden photos of the places of the collection, in the order of the places. */
  listCoverCandidates(
    tx: TransactionContext,
    collectionId: string,
  ): Promise<readonly CoverCandidate[]>;
  /**
   * The automatic cover of a published collection as a guest sees it (first ready photo of the
   * first place that has one; hidden photos are dropped by the policy of `place_photos`).
   * Run in the guest context.
   */
  findPublicAutoCoverPhotoId(tx: TransactionContext, collectionId: string): Promise<string | null>;
  /**
   * Sets or clears (`null`) the cover. `"rejected"` when the database refuses the photo
   * (it is not a ready, visible photo of a place in this collection, error 23514); the
   * transaction stays usable after it. `false` when no editable collection has this id.
   */
  setCollectionCover(
    tx: TransactionContext,
    collectionId: string,
    photoId: string | null,
  ): Promise<boolean | "rejected">;
  /** Collections of one organization, newest change first, at most MAX_COLLECTIONS_PER_LIST (curator list). */
  listOrganizationCollections(
    tx: TransactionContext,
    organizationId: string,
  ): Promise<readonly CuratorCollectionSummary[]>;
  /**
   * How many collections the curator list of the organization shows. Takes a
   * transaction lock on the organization first (held to the end of the
   * transaction), so two simultaneous creations cannot both take the last place.
   */
  countOrganizationCollections(tx: TransactionContext, organizationId: string): Promise<number>;
  /** Places of a collection with their positions, in order. */
  listCollectionPlaces(
    tx: TransactionContext,
    collectionId: string,
  ): Promise<readonly CuratorPlaceItem[]>;
  /** Places of the organization that are not in the collection, at most MAX_PLACES_PER_COLLECTION (the picker of the editor). */
  listPlacesOutsideCollection(
    tx: TransactionContext,
    organizationId: string,
    collectionId: string,
  ): Promise<readonly CuratorOwnPlace[]>;
  /** Place ids of a collection in order. */
  listCollectionPlaceIds(tx: TransactionContext, collectionId: string): Promise<readonly string[]>;
  listCollectionPositions(tx: TransactionContext, collectionId: string): Promise<readonly number[]>;
  insertPlace(
    tx: TransactionContext,
    organizationId: string,
    values: PlaceInput,
    /** Sources of the description; absent: none. */
    references?: readonly DescriptionReference[],
  ): Promise<PlaceRow>;
  findEditablePlace(tx: TransactionContext, id: string): Promise<PlaceRow | null>;
  /** True when the place exists in the organization and the actor may edit it. */
  placeInOrganization(
    tx: TransactionContext,
    placeId: string,
    organizationId: string,
  ): Promise<boolean>;
  updatePlace(
    tx: TransactionContext,
    id: string,
    version: number,
    values: PlaceInput,
    /** What to do with the closure: keep it, clear it or write a new one. */
    availability: Exclude<UnavailabilityChange, { kind: "invalid" }>,
    /** The new list of sources; absent: the stored one stays. */
    references?: readonly DescriptionReference[],
  ): Promise<PlaceRow | null | Readonly<{ rejected: "unavailableUntil" | "unavailableMessage" }>>;
  /**
   * After a curator changed the description: the source row of the place (if it has one)
   * says the description was written by a person (`curator`).
   */
  markDescriptionCurated(tx: TransactionContext, placeId: string): Promise<void>;
  /** `false` when the place is already in the collection. */
  linkPlace(
    tx: TransactionContext,
    collectionId: string,
    placeId: string,
    organizationId: string,
    position: number,
  ): Promise<boolean>;
  unlinkPlace(tx: TransactionContext, collectionId: string, placeId: string): Promise<boolean>;
  reorderPlaces(
    tx: TransactionContext,
    collectionId: string,
    placeIds: readonly string[],
  ): Promise<void>;
  findPublishedCollection(
    tx: TransactionContext,
    slug: string,
  ): Promise<PublishedCollection | null>;
  /**
   * Published collections of the same approved organization and of the other kind than `kind`
   * that share at least one public place with the collection, the most shared places first,
   * at most MAX_RELATED_COLLECTIONS. Guest context; the count is computed, nothing is stored.
   */
  listRelatedCollections(
    tx: TransactionContext,
    collectionId: string,
    kind: CollectionKind,
  ): Promise<readonly RelatedCollection[]>;
  findPublishedPlace(tx: TransactionContext, id: string): Promise<PublishedPlace | null>;
  /** The cover (with its credit and place) of a published collection, `null` when it has none. */
  findCollectionBanner(tx: TransactionContext, slug: string): Promise<CollectionBanner | null>;
  /**
   * Places with the given Wikidata ids that are in a published collection of an approved
   * organization and have a ready, visible photo (at least 1100 px wide, at most 16:9): one place
   * per id (the smallest `id`, a stable choice), with that photo. Guest context.
   */
  findHomeBannerCandidates(
    tx: TransactionContext,
    qids: readonly string[],
  ): Promise<readonly HomeBannerCandidate[]>;
  /** Published collections of approved organizations, first published most recently first, at most `limit`. */
  listRecentlyPublishedCollections(
    tx: TransactionContext,
    limit: number,
  ): Promise<readonly RecentCollection[]>;
  /** Addresses for the sitemap: published collections of approved organizations, at most `limit`. */
  listSitemapCollections(
    tx: TransactionContext,
    limit: number,
  ): Promise<readonly SitemapCollection[]>;
  /** Addresses for the sitemap: places of a published collection of an approved organization, at most `limit`. */
  listSitemapPlaces(tx: TransactionContext, limit: number): Promise<readonly SitemapPlace[]>;
  /** Published collections of approved organizations first published at or after `since`, newest first, at most `limit`. */
  listCollectionsPublishedSince(
    tx: TransactionContext,
    since: Date,
    limit: number,
  ): Promise<readonly NewCollection[]>;
  /**
   * Places that can be "Miejsce dnia": in a published collection of an approved organization,
   * with a description and a ready photo. Guest context.
   */
  countPlaceOfDayCandidates(tx: TransactionContext): Promise<number>;
  /** The candidate number `offset` (0-based) in the stable order of `id`, or `null`. */
  findPlaceOfDayAt(tx: TransactionContext, offset: number): Promise<PlaceOfTheDay | null>;
  /**
   * The pool of the new descriptions (section "Co kryją te miejsca"): everything that can be "Miejsce dnia" and got its first description
   * with sources on the Polish day `since` (YYYY-MM-DD) or later, in no particular order.
   * `addedOn` is that Polish day. Guest context.
   */
  listNewDescriptionCandidates(
    tx: TransactionContext,
    since: string,
  ): Promise<readonly Readonly<{ id: string; addedOn: string }>[]>;
  /**
   * The cards of the places of `ids` that can still be "Miejsce dnia", in no particular order.
   * `description` is only its beginning (enough for the first sentence). Guest context.
   */
  findNewDescriptionCards(
    tx: TransactionContext,
    ids: readonly string[],
  ): Promise<readonly PlaceOfTheDay[]>;
  /**
   * "W okolicy" (E12-3): published collections of approved organizations that have at least one
   * public place, with the mean of the coordinates of those places, newest first, at most `limit`.
   */
  listNearbyCandidates(tx: TransactionContext, limit: number): Promise<readonly NearbyCandidate[]>;
  /** Published collections of approved organizations by title, optionally of one region, at most `limit`. */
  listAllPublishedCollections(
    tx: TransactionContext,
    region: Region | null,
    limit: number,
  ): Promise<readonly RecentCollection[]>;
  /**
   * Public search (E12-2): at most `limit` collections and `limit` places (plus one, to say
   * there are more), the most relevant first; the score is counted by the database before
   * the limit. Sets a time limit for the transaction first (D-E12-10).
   */
  searchPublicCatalog(
    tx: TransactionContext,
    criteria: SearchCriteria,
    limit: number,
  ): Promise<SearchRows>;
  /**
   * The list behind the suggestion for a typo: name and address of every public place and title
   * of every public collection, with their voivodeships. The same conditions of visibility as
   * the search. Sets a time limit for the transaction first.
   */
  listSearchSuggestionEntries(tx: TransactionContext): Promise<readonly SuggestionEntry[]>;
  /** True when the error is the query being cancelled by the time limit. */
  isSearchTimeout(error: unknown): boolean;
}

export type CatalogDeps = Readonly<{
  withUserContext: <T>(
    actor: Pick<Actor, "id">,
    work: (tx: TransactionContext) => Promise<T>,
  ) => Promise<T>;
  withGuestContext: <T>(work: (tx: TransactionContext) => Promise<T>) => Promise<T>;
  limiter: ActionRateLimiter;
  repository: CatalogRepository;
  /** Integer in [0, max): slug suffixes. */
  random: (max: number) => number;
}>;

// The answer of every curator use case; a handler maps it to a status code.
export type CuratorOutcome<T> =
  | Readonly<{ status: "ok"; value: T }>
  | Readonly<{ status: "unauthenticated" }>
  | Readonly<{ status: "forbidden" }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "rate_limited"; retryAfterSeconds: number }>
  | Readonly<{ status: "invalid"; errors: readonly string[] }>
  | Readonly<{
      status: "conflict";
      reason:
        | "stale_version"
        | "was_published"
        | "already_in_collection"
        | "too_many_places"
        | "too_many_collections"
        | "last_place_of_published_collection";
    }>
  | Readonly<{
      status: "unprocessable";
      reason: "no_places" | "already_published" | "not_published" | "cover_not_allowed";
    }>;
