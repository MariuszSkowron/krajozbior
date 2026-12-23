import Link from "next/link";
import type { ReactNode } from "react";

import { placeHref } from "@/app/places/[placeId]/place-context";
import { VisitMark } from "@/design-system/components/visit-mark";
import { PinIcon } from "@/design-system/icons/icons";
import type { PlaceThumb as PlaceThumbData } from "@/features/catalog/application/catalog-types";

import { CARDS_IN_COLLECTION_TEXTS } from "@/features/cards/domain/stash-texts";
import { formatPlaceAddress } from "@/features/catalog/domain/place-address";
import { closedBadge } from "@/features/catalog/domain/place-availability";
import { EVENT_PLACE_CARD_MARK } from "@/features/events/domain/event-notice";

import styles from "./album.module.css";
import { PlaceThumb } from "./place-thumb";

export type TilePlace = {
  id: string;
  name: string;
  address: string;
  position: number;
  thumb: PlaceThumbData | null;
  /** Last day of a closure that lasts today (already checked against today in Poland), or `null`. */
  closedUntil?: string | null;
  /** Odkrywca ma tu legendarną kartę (E6-5): kafelek dostaje znak z tekstem. Tylko dla właściciela karty. */
  legendaryCard?: boolean;
  /** Wizyta tu da kartę wiodącego wydarzenia (P-1): znak „Daje kartę”, ten sam styl, sam tekst. */
  eventCard?: boolean;
};

// Stan miejsca dla odkrywcy: odwiedzone na miejscu, z przeszłości albo jeszcze nie. Gość nie ma
// stanu (`null`): kafelek bez znacznika i bez przyciemnienia.
export type TileState = "on_site" | "past" | "todo" | null;

const STATE_WORDS = {
  on_site: "Odwiedzone",
  past: "Z przeszłości",
  todo: "Do odkrycia",
} as const;

// Numer miejsca z zerem wiodącym („01”), jak w makiecie.
const pad = (position: number) => String(position).padStart(2, "0");

// Kafelek miejsca w kolekcji (R3): zdjęcie 4:3 z numerem i stanem pod spodem, nazwą serifem i
// adresem. Odwiedzone mają znacznik (ptaszek, tylko ozdoba: stan niesie tekst) i cienką ramkę,
// nieodwiedzone są przyciemnione. Telefon: wiersz z miniaturą. Cały kafelek jest jednym linkiem;
// w trybie wyboru wizyt z przeszłości (`pick`) jest etykietą pola wyboru.
export function PlaceTile({
  place,
  state,
  pick,
  note,
  plain = false,
  collectionSlug,
}: Readonly<{
  place: TilePlace;
  /** Kolekcja, na której stronie stoi kafelek: miejsce otwiera się w jej kontekście. */
  collectionSlug?: string;
  state: TileState;
  pick?: ReactNode;
  note?: ReactNode;
  /**
   * Kafelek na liście bez kolejności (np. „Chcę zobaczyć”): bez numeru pozycji, bez etykiety
   * „Do odkrycia” i bez przyciemnienia. Wyróżnia tylko miejsca odwiedzone.
   */
  plain?: boolean;
}>) {
  const visited = state === "on_site" || state === "past";
  const dimmed = state === "todo" && !plain;
  const showState = state !== null && (!plain || visited);
  const closed = place.closedUntil ?? null;
  const closedMark =
    closed === null ? null : <span className={styles.closedMark}>{closedBadge(closed)}</span>;
  const body = (
    <>
      <span className={styles.photo}>
        {place.thumb === null ? <PinIcon className={styles.thumbPin} /> : null}
        <PlaceThumb thumb={place.thumb} />
        {visited ? (
          <span className={styles.badge} aria-hidden="true">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m5 12.5 4.5 4.5L19 7.5" />
            </svg>
          </span>
        ) : null}
      </span>
      <span className={styles.tileText}>
        {plain && !showState ? null : (
          <span className={styles.stateRow}>
            {plain ? null : pad(place.position)}
            {showState && state !== null ? (
              <>
                {plain ? null : " · "}
                {visited ? (
                  <VisitMark>{STATE_WORDS[state]}</VisitMark>
                ) : (
                  <span>{STATE_WORDS[state]}</span>
                )}
              </>
            ) : null}
          </span>
        )}
        <span className={styles.tileName}>{place.name}</span>
        {place.address === "" ? null : (
          <span className={styles.tileAddress}>{formatPlaceAddress(place.address)}</span>
        )}
        {/* Pod adresem, nie nad nazwą: tytuły kafelków w rzędzie zaczynają się na tej samej wysokości. */}
        {closedMark}
        {place.legendaryCard === true ? (
          <span className={styles.legendaryMark} data-testid="place-legendary-mark">
            {CARDS_IN_COLLECTION_TEXTS.placeMark}
          </span>
        ) : null}
        {place.eventCard === true ? (
          <span className={styles.legendaryMark} data-testid="place-event-card-mark">
            {EVENT_PLACE_CARD_MARK}
          </span>
        ) : null}
        {note === undefined ? null : <span className={styles.stateRow}>{note}</span>}
      </span>
    </>
  );

  return (
    <li className={`${styles.tile} ${visited ? styles.visited : ""} ${dimmed ? styles.todo : ""}`}>
      {pick === undefined ? (
        <Link
          className={styles.tileLink}
          href={
            collectionSlug === undefined
              ? `/places/${place.id}`
              : placeHref(place.id, collectionSlug)
          }
        >
          {body}
        </Link>
      ) : (
        <label className={styles.tileLink}>
          {pick}
          {body}
        </label>
      )}
    </li>
  );
}
