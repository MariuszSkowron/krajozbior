import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

import { CollectionComplete } from "@/design-system/components/collection-progress";
import { nextGoalParts } from "@/features/album/domain/next-place";
import type { CollectionBanner } from "@/features/catalog/application/catalog-types";
import { showsWhole } from "@/features/catalog/domain/collection-cover";
import { THUMB_WIDTH } from "@/features/media/domain/limits";

import { PhotoCreditLine } from "@/features/photos/ui/photo-credit";
import { inCollection, placeHref } from "../places/[placeId]/place-context";

import styles from "./home-banner.module.css";

// Okładka banera; z puli gościa (PR 4) ma jeszcze kadr (`object-position` na laptopie i telefonie).
type BannerCover = CollectionBanner & { focus?: Readonly<{ wide: string; narrow: string }> };

// Zdjęcie banera: natywne <img> z `srcset` (miniatura `w400` i plik `main`), wymiary z bazy
// rezerwują miejsce, kadr stylami (`object-fit: cover`; panoramy i zdjęcia pionowe w całości,
// Q4). Baner jest zdjęciem nad treścią strony, więc ładuje się od razu (`fetchPriority`).
export function BannerPhoto({
  cover,
  alt,
  className,
}: Readonly<{ cover: BannerCover; alt: string; className: string }>) {
  const main = `/media/p/${cover.photoId}/main`;
  const thumb = `/media/p/${cover.photoId}/w400`;
  const hasChoice = cover.width > THUMB_WIDTH;
  const whole = showsWhole(cover.width, cover.height);

  return (
    // eslint-disable-next-line @next/next/no-img-element -- plik z własnej trasy, bez optymalizatora
    <img
      className={`${className} ${whole ? styles.photoWhole : styles.photo}`}
      src={main}
      srcSet={hasChoice ? `${thumb} ${THUMB_WIDTH}w, ${main} ${cover.width}w` : undefined}
      sizes={hasChoice ? "(min-width: 90rem) 84rem, 100vw" : undefined}
      width={cover.width}
      height={cover.height}
      style={
        cover.focus === undefined
          ? undefined
          : ({
              "--focus-wide": cover.focus.wide,
              "--focus-narrow": cover.focus.narrow,
            } as CSSProperties)
      }
      alt={alt}
      decoding="async"
      fetchPriority="high"
    />
  );
}

// Podpis zdjęcia na banerze (D-58): jedna linia z miejscem jako linkiem; pełny podpis jest na
// stronie miejsca. Teksty z zewnątrz wstawia React jako tekst.
export function BannerCredit({
  cover,
  className,
  collectionSlug,
}: Readonly<{ cover: CollectionBanner; className: string; collectionSlug?: string }>) {
  return (
    <PhotoCreditLine
      photo={cover}
      place={{
        id: cover.placeId,
        name: cover.placeName,
        href: inCollection(`/places/${cover.placeId}`, collectionSlug),
      }}
      className={className}
      linkClassName={styles.creditLink}
    />
  );
}

// Baner strony głównej (R3, D-57): zdjęcie na całą szerokość ramy, na nim treść (dzieci) i podpis
// zdjęcia. Gość: nagłówek, akapit i przyciski; odkrywca bez zapisanej kolekcji: stan pusty.
// Bez zdjęcia: spokojne tło zastępcze i tekst w kolorach motywu.
export function HomeBanner({
  cover,
  size: variant = "tall",
  children,
}: Readonly<{
  cover: BannerCover | null;
  /** `short`: baner z jednym zdaniem (stan pusty), niższy niż `tall` gościa. */
  size?: "tall" | "short";
  children: ReactNode;
}>) {
  const size = variant === "short" ? styles.short : styles.tall;

  if (cover === null) {
    return (
      <div className={`${styles.banner} ${styles.plain} ${size}`}>
        <div className={styles.body}>{children}</div>
      </div>
    );
  }

  return (
    <div className={`${styles.banner} ${styles.withPhoto} ${size}`}>
      <BannerPhoto cover={cover} alt={cover.placeName} className={styles.settle} />
      <div className={styles.body}>
        {children}
        <BannerCredit cover={cover} className={styles.credit} />
      </div>
    </div>
  );
}

// Baner odkrywcy z zapisaną kolekcją: okładka tej kolekcji, tytuł, etykieta i duża liczba
// postępu. Cały baner jest jednym linkiem do kolekcji; podpis zdjęcia stoi pod nim, bo linki
// nie mogą być zagnieżdżone. Pasek jest ozdobą (liczba jest w tekście dla czytnika).
export function SavedCollectionBanner({
  cover,
  href,
  collectionSlug,
  eyebrow,
  title,
  progress,
  nextGoal = null,
}: Readonly<{
  cover: CollectionBanner | null;
  href: string;
  /** Slug kolekcji z banera: miejsce kolejnego celu otwiera się w jej kontekście. */
  collectionSlug: string;
  eyebrow: string;
  title: string;
  progress: Readonly<{ visited: number; total: number }> | null;
  /** Kolejny cel kolekcji: pod banerem, poza linkiem (linki nie mogą być zagnieżdżone). */
  nextGoal?: Readonly<{ id: string; name: string; closedUntil?: string | null }> | null;
}>) {
  // On the start page the explorer's position is unknown, so the goal is said without a distance.
  const goal = nextGoalParts(null, nextGoal?.closedUntil ?? null);

  return (
    <div
      className={`${styles.saved} ${nextGoal === null ? "" : styles.withGoal} ${cover === null ? "" : styles.goalOnPhoto}`}
    >
      <Link
        className={`${styles.banner} ${styles.compact} ${cover === null ? styles.plain : styles.withPhoto} ${styles.link}`}
        href={href}
      >
        {cover === null ? null : <BannerPhoto cover={cover} alt="" className={styles.still} />}
        <div className={`${styles.body} ${styles.savedBody}`}>
          <div>
            <span className={styles.eyebrow}>{eyebrow}</span>
            <h3 className={styles.savedTitle}>{title}</h3>
          </div>
          {progress === null || progress.total === 0 ? null : (
            <span className={styles.count}>
              <span className={styles.srOnly}>
                {progress.visited}/{progress.total} odwiedzone
                {progress.visited >= progress.total ? ". Kolekcja kompletna" : ""}
              </span>
              <span className={styles.countNumber} aria-hidden="true">
                <span className={styles.countBig}>{progress.visited}</span>
                <span className={styles.countOf}>/{progress.total}</span>
              </span>
              <span className={styles.eyebrow} aria-hidden="true">
                {progress.visited >= progress.total ? <CollectionComplete /> : "odwiedzone"}
              </span>
              <span className={styles.bar} aria-hidden="true">
                <span
                  className={styles.fill}
                  style={{ "--fill": progress.visited / progress.total } as CSSProperties}
                />
              </span>
            </span>
          )}
        </div>
      </Link>
      {nextGoal === null ? null : (
        <div className={styles.nextGoal}>
          <p className={styles.nextGoalText}>
            {goal.lead}{" "}
            <Link href={placeHref(nextGoal.id, collectionSlug)} className={styles.nextGoalName}>
              {nextGoal.name}
            </Link>
            {goal.trail}
          </p>
          {/* Bez kotwicy: strona miejsca otwiera się od nazwy, a przycisk potwierdzenia jest na niej
              przypięty na dole (kotwica przewijała stronę za nazwę miejsca). Miejsce otwiera się w
              kontekście kolekcji z banera i od razu sprawdza położenie (jedno dotknięcie). */}
          {nextGoal.closedUntil == null ? (
            <Link
              className="button button--primary"
              href={placeHref(nextGoal.id, collectionSlug, { check: true })}
            >
              Jestem na miejscu
            </Link>
          ) : (
            // A place closed today: no main button that checks the position, only a way to the
            // place, where the notice and the confirmation (still possible) are.
            <Link className="button button--outline" href={placeHref(nextGoal.id, collectionSlug)}>
              Zobacz miejsce
            </Link>
          )}
        </div>
      )}
      {cover === null ? null : (
        <BannerCredit
          cover={cover}
          className={styles.creditBelow}
          collectionSlug={collectionSlug}
        />
      )}
    </div>
  );
}
