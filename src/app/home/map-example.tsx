import Link from "next/link";

import { StatusBadge } from "@/design-system/components/status-badge";
import { VisitMark } from "@/design-system/components/visit-mark";
import type { PublishedCollection } from "@/features/catalog/application/catalog-types";

import styles from "./map-example.module.css";

// „Tak rośnie Twoja mapa”: przykład mapy na jednej krainie, z prawdziwymi zdjęciami i liczbą miejsc.
// Nic tu nie jest stanem odbiorcy: trzy pierwsze kafelki są pokazane jako odwiedzone, bez dat.
// Kafelki nie są odnośnikami i dla czytnika ekranu są ozdobą; słyszy on jedno zdanie o przykładzie.
// Autor i licencja zdjęcia są na stronie miejsca, jak przy miniaturach w kolekcji (D-55 pkt 2).

/** The land of the example: its address and its name in the cases the texts need. */
export const MAP_EXAMPLE = {
  slug: "ziemia-klodzka-n1s2cj",
  name: "Ziemia Kłodzka",
  inName: "w Ziemi Kłodzkiej",
  link: "Zobacz Ziemię Kłodzką",
} as const;

const TILES = 6;
const VISITED = 3;

export type MapExampleData = Readonly<{
  total: number;
  places: readonly Readonly<{ id: string; name: string; photoId: string }>[];
}>;

/** The first six places with a photo, or `null` when the land has too few to show. */
export function mapExampleData(collection: PublishedCollection): MapExampleData | null {
  const places = collection.places
    .flatMap(({ id, name, thumb }) =>
      thumb === null ? [] : [{ id, name, photoId: thumb.photoId }],
    )
    .slice(0, TILES);

  return places.length < TILES ? null : { total: collection.placeCount, places };
}

export function MapExample({
  data,
  title,
}: Readonly<{ data: MapExampleData | null; title: string }>) {
  if (data === null) {
    return null;
  }

  return (
    <section className={styles.section} aria-labelledby="przyklad-title">
      <h2 id="przyklad-title">{title}</h2>
      <p className={styles.srOnly}>
        Przykład: {MAP_EXAMPLE.inName} odwiedzono {VISITED} z {data.total} miejsc.
      </p>
      <div className={styles.head} aria-hidden="true">
        <StatusBadge tone="neutral">Przykład</StatusBadge>
        <span>
          {MAP_EXAMPLE.name} · {VISITED}/{data.total}
        </span>
      </div>
      <ul className={styles.tiles} aria-hidden="true">
        {data.places.map((place, index) => (
          <li key={place.id} className={index < VISITED ? styles.visited : styles.todo}>
            {/* eslint-disable-next-line @next/next/no-img-element -- plik z własnej trasy, bez optymalizatora */}
            <img
              className={styles.photo}
              src={`/media/p/${place.photoId}/w400`}
              alt=""
              loading="lazy"
              decoding="async"
            />
            <span className={styles.name}>{place.name}</span>
            {index < VISITED ? (
              <span className={styles.mark}>
                <VisitMark>Odwiedzone</VisitMark>
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      <Link className={styles.link} href={`/collections/${MAP_EXAMPLE.slug}`}>
        {MAP_EXAMPLE.link}
      </Link>
      <p className={styles.note}>Zapełnia się w Twoim tempie.</p>
    </section>
  );
}
