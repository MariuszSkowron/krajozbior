import Link from "next/link";
import type { ReactNode } from "react";

import {
  buildPhotoCredit,
  CHANGED_LABEL,
  CHANGES_HREF,
  type PhotoCredit as PhotoCreditData,
  type PhotoCreditInput,
} from "@/features/photos/domain/photo-credit";

import styles from "./photo-credit.module.css";

// „fot. Autor, Wikimedia Commons · Licencja · zmieniono”: wspólna część krótkiego i pełnego
// podpisu. Teksty z zewnątrz (autor, tytuł) wstawia React jako tekst; adresy w bazie mają
// wymuszone `https://`. „zmieniono” prowadzi do wyjaśnienia na stronie „Źródła danych”.
function CreditParts({
  credit,
  link,
}: Readonly<{ credit: PhotoCreditData; link: string | undefined }>): ReactNode {
  return (
    <>
      fot.{" "}
      {credit.author.url === null ? (
        credit.author.text
      ) : (
        <a className={link} href={credit.author.url} rel="ugc nofollow noopener noreferrer">
          {credit.author.text}
        </a>
      )}
      {credit.source === null ? null : (
        <>
          ,{" "}
          <a className={link} href={credit.source.url} rel="noopener noreferrer">
            {credit.source.label}
          </a>
        </>
      )}{" "}
      ·{" "}
      {credit.license.url === null ? (
        credit.license.label
      ) : (
        <a className={link} href={credit.license.url} rel="noopener noreferrer">
          {credit.license.label}
        </a>
      )}
      {credit.changed ? (
        <>
          {" "}
          ·{" "}
          <Link className={link} href={CHANGES_HREF}>
            {CHANGED_LABEL}
          </Link>
        </>
      ) : null}
    </>
  );
}

// Krótki podpis zdjęcia (D-58): jedna linia „Miejsce · fot. Autor, Wikimedia Commons · Licencja ·
// zmieniono”; nazwa miejsca prowadzi do jego strony, źródło i licencja do swoich stron. Pełny
// podpis (`PhotoCredit`) jest tylko na stronie miejsca. `className` i `linkClassName` dają kolory
// zależne od tła (zdjęcie albo strona).
export function PhotoCreditLine({
  photo,
  place,
  className,
  linkClassName,
}: Readonly<{
  photo: PhotoCreditInput;
  /** `href`: inny adres strony miejsca niż sam `/places/<id>` (np. z kolekcją, z której się idzie). */
  place: Readonly<{ id: string; name: string; href?: string }> | null;
  className?: string;
  linkClassName?: string;
}>) {
  const credit = buildPhotoCredit(photo);
  const link = linkClassName ?? styles.lineLink;
  const placeLink = place === null ? "" : (place.href ?? `/places/${place.id}`);

  return (
    <p className={className ?? styles.line}>
      {place === null ? null : credit.title === null ? (
        <>
          <Link className={link} href={placeLink}>
            {place.name}
          </Link>{" "}
          ·{" "}
        </>
      ) : (
        // Ten sam format co podpis na stronie miejsca („tytuł”, fot. …); tytuł prowadzi do miejsca.
        <>
          <Link className={link} href={placeLink}>
            {`„${credit.title}”`}
          </Link>
          ,{" "}
        </>
      )}
      <CreditParts credit={credit} link={link} />
    </p>
  );
}

// Podpis zdjęcia na stronie miejsca (E4-2b, S2): „Tytuł”, fot. Autor, Wikimedia Commons · Licencja
// · zmieniono. To osobna rzecz niż linia źródeł danych miejsca (`PlaceSources`), która mówi, skąd
// są dane. Wymogi licencji CC: autor, licencja z linkiem w dokładnej wersji, źródło, tytuł
// (licencje 3.0) i zaznaczenie zmiany.
//
// `PhotoCreditText` to ten sam podpis jako sam tekst (bez `figcaption` i akapitu), do slotu
// `photoCredit` karty legendarnej (D-56 pkt 3, DT-E6-4a-12): zaczyna się od rodzaju („Zdjęcie: …”),
// żeby czytnik ekranu przypisał autora i licencję obrazowi. Kolory i rozmiar daje slot karty.
export function PhotoCreditText({ photo }: Readonly<{ photo: PhotoCreditInput }>) {
  const credit = buildPhotoCredit(photo);

  return (
    <>
      Zdjęcie: {credit.title === null ? null : `„${credit.title}”, `}
      <CreditParts credit={credit} link={undefined} />
    </>
  );
}

export function PhotoCredit({ photo }: Readonly<{ photo: PhotoCreditInput }>) {
  const credit = buildPhotoCredit(photo);

  return (
    <figcaption className={styles.credit}>
      <p>
        {credit.title === null ? null : `„${credit.title}”, `}
        <CreditParts credit={credit} link={undefined} />
      </p>
    </figcaption>
  );
}
