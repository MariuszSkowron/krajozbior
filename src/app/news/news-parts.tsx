import Link from "next/link";

import { cardCoverImage } from "@/features/catalog/domain/collection-cover";
import type { PublicNewsCard } from "@/features/news/application/news-read-types";
import { NEWS_KIND_LABELS } from "@/features/news/domain/news";
import { NEWS_LINK_REL, type NewsBodyParagraph } from "@/features/news/domain/news-body";
import {
  formatEventDays,
  formatNewsDate,
  newsDateTime,
  organizationInitial,
  showsNewsPhotoWhole,
} from "@/features/news/domain/news-view";

import styles from "./news.module.css";

/**
 * Napis przy organizacji (Q4): zespół Krajozbioru nie jest „zweryfikowaną organizacją”. Przy
 * redakcji karta pokazuje samą nazwę, bez drugiego napisu o tym samym autorze.
 */
export function verificationLabel(verification: PublicNewsCard["verification"]): string {
  return verification === "editorial" ? "Zespół Krajozbioru" : "Zweryfikowana organizacja";
}

/** Inicjał, nazwa organizacji i napis weryfikacji; inicjał jest dekoracją (nazwa stoi obok). */
export function NewsOrganization({
  name,
  verification,
}: Readonly<{ name: string; verification: PublicNewsCard["verification"] }>) {
  return (
    <p className={styles.organization}>
      <span className={styles.initial} aria-hidden="true">
        {organizationInitial(name)}
      </span>
      <span>
        <span className={styles.organizationName}>{name}</span>
        {verification === "editorial" ? null : ` · ${verificationLabel(verification)}`}
      </span>
    </p>
  );
}

/** Sam rodzaj nad tytułem: data publikacji nie stoi w nadtytule, żeby nie wyglądała na termin wydarzenia. */
export function NewsKicker({ card }: Readonly<{ card: PublicNewsCard }>) {
  return (
    <p className={styles.kicker}>
      <span>{NEWS_KIND_LABELS[card.kind]}</span>
    </p>
  );
}

/** „Dodano 22.11.2026”: data publikacji z opisem, w linii z autorem. */
export function NewsPublished({ card }: Readonly<{ card: PublicNewsCard }>) {
  return (
    <p className={styles.published}>
      Dodano{" "}
      <time dateTime={newsDateTime(card.publishedAt)}>{formatNewsDate(card.publishedAt)}</time>
    </p>
  );
}

export function NewsEventDays({ card }: Readonly<{ card: PublicNewsCard }>) {
  return card.eventStartsOn === null ? null : (
    <p className={styles.eventDays}>
      Termin:{" "}
      <time dateTime={card.eventStartsOn}>
        {formatEventDays(card.eventStartsOn, card.eventEndsOn)}
      </time>
    </p>
  );
}

/**
 * Pole zdjęcia aktualności (lista i Start): ozdoba z pustym `alt`. Zdjęcie poziome i kwadratowe
 * wypełnia pole (przycięte stylami). Pionowe i bardzo szeroka panorama pokazują się w całości, a
 * wolne pasy wypełnia rozmyta, przyciemniona kopia tego samego zdjęcia (ten sam adres i srcSet),
 * ukryta przed czytnikiem ekranu (`showsNewsPhotoWhole`). Rozmiar pola ustawia `className` (karta
 * listy ustawia go w siatce, wiersz na Starcie własną miniaturą).
 *
 * `responsive`: karta listy. Na telefonie pole ma całą szerokość karty, więc przy gęstym ekranie
 * przeglądarka bierze plik główny (`srcSet` i `sizes` jak na innych kartach). Miniatura na Starcie
 * zawsze bierze `w400`: przy zwykłym tekście jest mała, a przy bardzo dużym, gdy staje nad opisem,
 * może być mniej ostra.
 */
export function NewsPhoto({
  image,
  responsive = false,
  className,
}: Readonly<{
  image: NonNullable<ReturnType<typeof cardCoverImage>>;
  responsive?: boolean;
  className?: string;
}>) {
  const srcSet = responsive ? image.srcSet : undefined;
  const sizes = responsive ? image.sizes : undefined;
  const whole = showsNewsPhotoWhole(image.width, image.height);

  return (
    <div className={className === undefined ? styles.image : `${styles.image} ${className}`}>
      {whole ? (
        // eslint-disable-next-line @next/next/no-img-element -- plik z własnej trasy, bez optymalizatora
        <img
          className={styles.imageBackdrop}
          src={image.src}
          srcSet={srcSet}
          sizes={sizes}
          alt=""
          aria-hidden="true"
          loading="lazy"
          decoding="async"
        />
      ) : null}
      {/* eslint-disable-next-line @next/next/no-img-element -- plik z własnej trasy, bez optymalizatora */}
      <img
        className={whole ? styles.imageWhole : undefined}
        src={image.src}
        srcSet={srcSet}
        sizes={sizes}
        width={image.width}
        height={image.height}
        alt=""
        loading="lazy"
        decoding="async"
      />
    </div>
  );
}

/**
 * Karta listy na całą szerokość listy: na komputerze zdjęcie po lewej (do 25 rem) i tekst obok, na
 * telefonie zdjęcie 3:2 nad tekstem. `<article>` z jednym
 * linkiem, tytułem, rozciągniętym na całą kartę. Zdjęcie jest ozdobą (pusty `alt`): tytuł stoi
 * obok; miniatura nie ma podpisu (D-55 pkt 2). Wpis bez zdjęcia jest kartą tekstową na jedną
 * kolumnę, bez pustego pola (S-1).
 */
export function NewsCard({
  card,
  featured,
}: Readonly<{ card: PublicNewsCard; featured: boolean }>) {
  const image = cardCoverImage(card.cover);
  const className = [styles.card, featured ? styles.featured : null, image ? null : styles.plain]
    .filter(Boolean)
    .join(" ");

  return (
    <article className={className}>
      {image === null ? null : <NewsPhoto image={image} responsive />}
      <div className={styles.cardBody}>
        <NewsKicker card={card} />
        <h2 className={styles.cardTitle}>
          <Link className={styles.cardLink} href={`/news/${card.slug}`}>
            {card.title}
          </Link>
        </h2>
        <NewsEventDays card={card} />
        <p className={styles.lead}>{card.lead}</p>
        <NewsOrganization name={card.organization.name} verification={card.verification} />
        <NewsPublished card={card} />
      </div>
    </article>
  );
}

/**
 * Treść aktualności: akapity i linki `https://` z `parseNewsBody`. Fragmenty są węzłami
 * tekstowymi Reacta (nigdy `dangerouslySetInnerHTML`), więc znaczniki i `javascript:` w treści
 * zostają zwykłym tekstem. Adres wpisany z literami spoza ASCII pokazujemy w postaci `xn--`
 * z dopiskiem, co wpisał autor (ostrzeżenie przed podobnym wyglądem znaków).
 */
export function NewsBody({ paragraphs }: Readonly<{ paragraphs: readonly NewsBodyParagraph[] }>) {
  return (
    <div className={styles.body}>
      {paragraphs.map((fragments, paragraphIndex) => (
        <p key={paragraphIndex}>
          {fragments.map((fragment, index) =>
            fragment.kind === "text" ? (
              <span key={index}>{fragment.text}</span>
            ) : (
              <span key={index}>
                <a href={fragment.href} rel={NEWS_LINK_REL}>
                  {fragment.text}
                </a>
                {fragment.original === null ? null : <> {`(autor wpisał: ${fragment.original})`}</>}
              </span>
            ),
          )}
        </p>
      ))}
    </div>
  );
}
