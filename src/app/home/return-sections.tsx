import Link from "next/link";

import { CollectionCard } from "@/design-system/components/collection-card";
import type { HomeReturn } from "@/features/album/application/album-types";
import { saveNudgeText } from "@/features/album/domain/home-return";
import type { NewCollection, PlaceOfTheDay } from "@/features/catalog/application/catalog-types";
import { regionsLabelOf } from "@/features/catalog/domain/collection";
import { cardCoverImage } from "@/features/catalog/domain/collection-cover";
import { formatPlaceCount } from "@/features/catalog/domain/place-count";
import { firstSentence } from "@/features/catalog/domain/place-of-day";
import type { PublicNewsCard } from "@/features/news/application/news-read-types";
import { formatSavedDate } from "@/features/want-to-see/domain/saved-date";

import catalog from "../catalog.module.css";
import { NewsEventDays, NewsKicker, NewsPhoto, NewsPublished } from "../news/news-parts";
import styles from "./home-sections.module.css";
import { SaveNudgeButton } from "./save-nudge-button";

// Powody do powrotu na Starcie (D-58 pkt 4, D3): sekcje z istniejących danych. Każda czyta tylko
// dane publiczne albo własne dane odkrywcy; nieudany odczyt wyłącza jedną sekcję (`null`), a nie
// stronę. Teksty: raport audytu, sekcja 6 (zaakceptowane) i [P] oznaczone w raporcie zadania.

/** „Masz już miejsca z tej kolekcji”: zachęta do zapisu zaczętej, niezapisanej kolekcji. */
export function SaveStartedCollection({ value }: Readonly<{ value: HomeReturn }>) {
  const collection = value.saveNudge;

  if (collection === null) {
    return null;
  }

  return (
    <section className={styles.section} aria-labelledby="zapisz-title">
      <h2 id="zapisz-title">Masz już miejsca z tej kolekcji</h2>
      <div className={styles.empty}>
        <p>{saveNudgeText(collection)}</p>
        <div className={styles.nudgeActions}>
          <SaveNudgeButton collectionId={collection.id} />
          <Link className="button button--outline" href={`/collections/${collection.slug}`}>
            Zobacz kolekcję
          </Link>
        </div>
      </div>
    </section>
  );
}

/** „Miejsce dnia”: jedno miejsce na dobę dla wszystkich. Bez kandydata sekcji nie ma. */
export function PlaceOfTheDaySection({ place }: Readonly<{ place: PlaceOfTheDay | null }>) {
  if (place === null) {
    return null;
  }

  const image = cardCoverImage(place.photo);

  return (
    <section className={styles.section} aria-labelledby="miejsce-dnia-title">
      <h2 id="miejsce-dnia-title">Miejsce dnia</h2>
      <article className={styles.day}>
        {image === null ? null : (
          // eslint-disable-next-line @next/next/no-img-element -- plik z własnej trasy, bez optymalizatora
          <img
            className={styles.dayImage}
            src={image.src}
            srcSet={image.srcSet}
            sizes={image.sizes}
            width={image.width}
            height={image.height}
            alt={image.alt}
            loading="lazy"
            decoding="async"
          />
        )}
        <div className={styles.dayBody}>
          <h3 className={styles.dayTitle}>{place.name}</h3>
          <p>{firstSentence(place.description)}</p>
          <p className={styles.visitMeta}>
            z kolekcji{" "}
            <Link href={`/collections/${place.collection.slug}`}>{place.collection.title}</Link>
          </p>
          <Link className="button button--outline" href={`/places/${place.id}`}>
            Zobacz miejsce
          </Link>
        </div>
      </article>
    </section>
  );
}

/** Wiersz sekcji „Co kryją te miejsca” i „Aktualności”: cały jest linkiem nazwy, a ze zdjęciem ma miniaturę. */
function linkedRowClass(withPhoto: boolean): string {
  return [styles.visit, styles.linkedRow, withPhoto ? styles.newsRow : null]
    .filter(Boolean)
    .join(" ");
}

/**
 * „Co kryją te miejsca” (w kodzie „nowe opisy”): do trzech miejsc z niedawno dodanym opisem, w
 * układzie „Aktualności”. Bez nich sekcja znika.
 */
export function NewDescriptionsSection({
  places,
}: Readonly<{ places: readonly PlaceOfTheDay[] | null }>) {
  if (places === null || places.length === 0) {
    return null;
  }

  return (
    <section className={styles.section} aria-labelledby="nowe-opisy-title">
      <h2 id="nowe-opisy-title">Co kryją te miejsca</h2>
      <ul className={`${styles.visits} ${styles.newsList}`}>
        {places.map((place) => {
          const image = cardCoverImage(place.photo);

          return (
            <li key={place.id} className={linkedRowClass(image !== null)}>
              {image === null ? null : <NewsPhoto image={image} className={styles.newsThumb} />}
              <div className={styles.newsText}>
                <Link
                  className={`${catalog.itemTitle} ${styles.visitName}`}
                  href={`/places/${place.id}`}
                >
                  {place.name}
                </Link>
                <p>{firstSentence(place.description)}</p>
                <p className={styles.visitMeta}>
                  z kolekcji{" "}
                  <Link href={`/collections/${place.collection.slug}`}>
                    {place.collection.title}
                  </Link>
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** „Nowe kolekcje”: do trzech kart z ostatnich 30 dni; bez nich sekcja znika. */
export function NewCollectionsSection({
  collections,
}: Readonly<{ collections: readonly NewCollection[] | null }>) {
  if (collections === null || collections.length === 0) {
    return null;
  }

  return (
    <section className={styles.section} aria-labelledby="nowe-title">
      <h2 id="nowe-title">Nowe kolekcje</h2>
      <ul className={styles.cards}>
        {collections.map((collection) => (
          <li key={collection.id}>
            <CollectionCard
              href={`/collections/${collection.slug}`}
              title={collection.title}
              regionLabel={regionsLabelOf(collection)}
              cover={cardCoverImage(collection.cover)}
              note={`dodana ${formatSavedDate(collection.firstPublishedAt)} · ${formatPlaceCount(collection.placeCount)} · ${collection.organization.name}`}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** „Aktualności i wydarzenia”: do trzech najnowszych wpisów; bez wpisów sekcja znika. */
export function NewsHighlights({ cards }: Readonly<{ cards: readonly PublicNewsCard[] | null }>) {
  if (cards === null || cards.length === 0) {
    return null;
  }

  return (
    <section className={styles.section} aria-labelledby="aktualnosci-title">
      <div className={styles.sectionHead}>
        <h2 id="aktualnosci-title">Aktualności i wydarzenia</h2>
        <Link className={styles.sectionLink} href="/news">
          Wszystkie aktualności
        </Link>
      </div>
      <ul className={`${styles.visits} ${styles.newsList}`}>
        {cards.map((card) => {
          const image = cardCoverImage(card.cover);

          return (
            <li key={card.slug} className={linkedRowClass(image !== null)}>
              {image === null ? null : <NewsPhoto image={image} className={styles.newsThumb} />}
              <div className={styles.newsText}>
                <NewsKicker card={card} />
                <Link
                  className={`${catalog.itemTitle} ${styles.visitName}`}
                  href={`/news/${card.slug}`}
                >
                  {card.title}
                </Link>
                {card.eventStartsOn === null ? (
                  <NewsPublished card={card} />
                ) : (
                  <NewsEventDays card={card} />
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
