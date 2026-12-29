import Link from "next/link";
import type { ReactNode } from "react";

import { CollectionCard } from "@/design-system/components/collection-card";
import { StatusBadge } from "@/design-system/components/status-badge";
import type { OwnCollectionSummary } from "@/features/own-collections/application/own-collection-types";
import { OWN_REGION_LABELS } from "@/features/own-collections/domain/own-collection";
import type { SavedCollectionSummary } from "@/features/album/application/album-types";
import { HOME_FAVORITES_ON_PHONE } from "@/features/album/domain/home-album";
import { progressCounts } from "@/features/album/domain/progress";
import type { CollectionBanner } from "@/features/catalog/application/catalog-types";
import { REGION_LABELS } from "@/features/catalog/domain/collection";

import { HomeBanner, SavedCollectionBanner } from "./home-banner";
import bannerStyles from "./home-banner.module.css";
import styles from "./home-sections.module.css";

// „Moje kolekcje” (R3, D-57): zapisane przez odkrywcę, ostatnio używane na górze. Pierwsza z nich
// to baner z okładką i postępem (cały jednym linkiem); bez zapisanej kolekcji baner pokazuje
// zdjęcie gościa i istniejący tekst stanu pustego. Pozostałe zapisane kolekcje to zwykłe karty
// (`MoreFavoriteCollections`), żeby nic nie znikało ze strony. Stan pusty to samo zdanie na niskim banerze; do wszystkich kolekcji odsyła niżej „Wszystkie kolekcje”.
export function FavoriteCollections({
  collections,
  banner,
  fallbackBanner,
  hasVisits = false,
  hasSaveNudge = false,
  ownCollections = [],
  nextGoal = null,
  children = null,
}: Readonly<{
  /** Karty pozostałych kolekcji (zapisanych i własnych): stoją w tej samej sekcji pod banerem. */
  children?: ReactNode;
  collections: readonly SavedCollectionSummary[];
  /** Własne kolekcje odkrywcy: bez zapisanej kolekcji stoją w sekcji zamiast pustego banera. */
  ownCollections?: readonly OwnCollectionSummary[];
  /** Kolejny cel pierwszej zapisanej kolekcji (przy banerze). */
  nextGoal?: Readonly<{ id: string; name: string; closedUntil?: string | null }> | null;
  /** Okładka pierwszej zapisanej kolekcji (`null`: brak zdjęcia albo nieudany odczyt). */
  banner: CollectionBanner | null;
  /** Zdjęcie banera, gdy odkrywca nie ma zapisanej kolekcji. */
  fallbackBanner: CollectionBanner | null;
  /** Odkrywca ma już wizytę: pusty stan nie twierdzi, że nie ma nic, tylko zachęca do zapisu. */
  hasVisits?: boolean;
  /**
   * Pod banerem stoi zachęta „Masz już miejsca z tej kolekcji” (zapis zaczętej kolekcji); ona
   * zastępuje zdanie stanu pustego, żeby odkrywca nie czytał go dwa razy.
   */
  hasSaveNudge?: boolean;
}>) {
  const [first] = collections;

  return (
    <section className={styles.section} aria-labelledby="ulubione-title">
      <div className={styles.sectionHead}>
        <h2 id="ulubione-title">Moje kolekcje</h2>
        {first === undefined && ownCollections.length === 0 ? null : (
          <Link className={styles.sectionLink} href="/my/collections">
            Wszystkie moje kolekcje
          </Link>
        )}
      </div>
      {first === undefined && ownCollections.length > 0 ? (
        <OwnCollectionCards collections={ownCollections} offset={0} />
      ) : first === undefined ? (
        <HomeBanner cover={fallbackBanner} size="short">
          {hasVisits && hasSaveNudge ? null : (
            <p className={bannerStyles.lead}>
              {hasVisits
                ? "Twój album już się zaczął. Zapisz kolekcję, którą chcesz zbierać."
                : "Zapisz pierwszą kolekcję, którą chcesz zbierać."}
            </p>
          )}
          <div className={bannerStyles.actions}>
            <Link className="button button--primary" href="#do-odkrycia">
              Zobacz kolekcje
            </Link>
          </div>
        </HomeBanner>
      ) : (
        <SavedCollectionBanner
          cover={banner}
          href={`/collections/${first.slug}`}
          collectionSlug={first.slug}
          eyebrow={`Kolekcja · ${REGION_LABELS[first.region]}`}
          title={first.title}
          progress={first.progress.kind === "progress" ? progressCounts(first.progress) : null}
          nextGoal={nextGoal}
        />
      )}
      {children}
    </section>
  );
}

// Własne kolekcje jako karty z paskiem i etykietą „Prywatna”, jak na stronie „Moje kolekcje”.
// `offset` to liczba kart przed nimi: telefon pokazuje łącznie `HOME_FAVORITES_ON_PHONE`.
function OwnCollectionItems({
  collections,
  offset,
}: Readonly<{ collections: readonly OwnCollectionSummary[]; offset: number }>) {
  return collections.map((collection, index) => (
    <li
      key={collection.id}
      className={offset + index >= HOME_FAVORITES_ON_PHONE ? styles.phoneHidden : undefined}
    >
      <CollectionCard
        headingLevel={3}
        href={`/my/collections/own/${collection.id}`}
        title={collection.title}
        regionLabel={OWN_REGION_LABELS[collection.region]}
        progress={{ visited: collection.visited, total: collection.total }}
      />
      <p className={styles.ownNote}>
        <StatusBadge tone="neutral">Prywatna</StatusBadge>
      </p>
    </li>
  ));
}

function OwnCollectionCards({
  collections,
  offset,
}: Readonly<{ collections: readonly OwnCollectionSummary[]; offset: number }>) {
  return (
    <ul className={styles.cards}>
      <OwnCollectionItems collections={collections} offset={offset} />
    </ul>
  );
}

// Pozostałe zapisane kolekcje (po pierwszej, która jest banerem): karty z postępem. Telefon
// pokazuje pierwsze cztery łącznie z banerem, komputer wszystkie (do sześciu).
export function MoreFavoriteCollections({
  collections,
  ownCollections = [],
}: Readonly<{
  collections: readonly SavedCollectionSummary[];
  /** Własne kolekcje stoją po zapisanych; bez zapisanych są w sekcji `FavoriteCollections`. */
  ownCollections?: readonly OwnCollectionSummary[];
}>) {
  const rest = collections.slice(1);

  if (collections.length === 0 || (rest.length === 0 && ownCollections.length === 0)) {
    return null;
  }

  return (
    <ul className={styles.cards}>
      {rest.map((collection, index) => (
        <li
          key={collection.id}
          className={index + 1 >= HOME_FAVORITES_ON_PHONE ? styles.phoneHidden : undefined}
        >
          <CollectionCard
            headingLevel={3}
            href={`/collections/${collection.slug}`}
            title={collection.title}
            regionLabel={REGION_LABELS[collection.region]}
            progress={progressCounts(collection.progress)}
          />
        </li>
      ))}
      <OwnCollectionItems collections={ownCollections} offset={1 + rest.length} />
    </ul>
  );
}
