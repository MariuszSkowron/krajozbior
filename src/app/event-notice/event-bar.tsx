import Link from "next/link";
import { Fragment } from "react";

import { MY_CARDS_PATH } from "@/features/cards/domain/stash-texts";
import {
  EVENT_CARD_PLACES_IN_COLLECTION,
  EVENT_HELD_LINK_LABEL,
  EVENT_HELD_SENTENCE,
  cardPlacesLabel,
  listSeparator,
  type EventBarModel,
  type ExcludedFollowUp,
} from "@/features/events/domain/event-notice";

import { placeHref } from "../places/[placeId]/place-context";

import styles from "./event-bar.module.css";
import { HeldLine } from "./held-line";

// Pasek wydarzenia z kartą specjalną na stronie kolekcji i miejsca (E6-S5, spec E6 5.4). Etykieta
// stoi w osobnej linii nad nazwą i czasem (na 320 px zawija się do dwóch linii, bez skrótu), pod
// nią opis kuratora (zwykły tekst, React go escapuje) i zdania w kolejności z domeny. Zwykła treść
// strony, nie komunikat na żywo. Nazwa stanu jest tekstem, nie kolorem. Pasek posiadacza karty
// (`held`) kończy zdanie o karcie odnośnikiem „Zobacz kartę”; adres podaje strona (`heldHref`),
// bo zależy od tego, gdzie pasek stoi.
export function EventBars({
  bars,
  heldHref,
  collectionSlug,
}: Readonly<{
  bars: readonly EventBarModel[];
  heldHref?: string;
  /** The collection the places of a bar belong to: their links keep its context (T-22). */
  collectionSlug?: string;
}>) {
  if (bars.length === 0) {
    return null;
  }

  return (
    <ul className={styles.list} data-testid="event-bars">
      {bars.map((bar) => (
        <li key={bar.id} className={styles.bar} data-testid="event-bar">
          <p className={styles.label}>{bar.label}</p>
          <p className={styles.title}>
            <strong>{bar.name}</strong>, {bar.when}
          </p>
          {bar.description === null ? null : (
            <p className={styles.description} data-testid="event-description">
              {bar.description}
            </p>
          )}
          {bar.lines.map((line, index) => (
            // The key is the sentence, not the index: the line of the owner is a new element after
            // a visit that gave the card, which `HeldLine` relies on (K5-01).
            <Fragment key={line}>
              {bar.held && index === 0 && heldHref !== undefined ? (
                <HeldLine className={styles.line} sentence={line} href={heldHref} />
              ) : (
                <p className={styles.line}>{line}</p>
              )}
              {index === 0 ? (
                <CardPlacesRow
                  cardPlaces={bar.cardPlaces}
                  collection={bar.collection}
                  slug={bar.linkSlug ?? collectionSlug}
                />
              ) : null}
            </Fragment>
          ))}
        </li>
      ))}
    </ul>
  );
}

// Gdzie jest karta wydarzenia: nazwy miejsc jako odnośniki (T-22, do pięciu) albo odnośnik do
// kolekcji (T-24, więcej niż pięć). Stoi zaraz po pierwszym zdaniu paska i pod zdaniem miejsca
// oznaczonego; bez nazw i bez kolekcji nie ma nic.
function CardPlacesRow({
  cardPlaces,
  collection,
  slug,
}: Readonly<{
  cardPlaces: EventBarModel["cardPlaces"];
  collection: EventBarModel["collection"];
  /** The collection the names are links in; without it the names are not shown. */
  slug: string | undefined;
}>) {
  if (cardPlaces !== null && slug !== undefined) {
    return (
      <p className={styles.line} data-testid="event-card-places">
        {cardPlacesLabel(cardPlaces.length)}{" "}
        {cardPlaces.map((place, position, all) => (
          <Fragment key={place.id}>
            {listSeparator(position, all.length)}
            <Link href={placeHref(place.id, slug)}>{place.name}</Link>
          </Fragment>
        ))}
        .
      </p>
    );
  }

  if (collection !== null) {
    return (
      <p className={styles.line} data-testid="event-card-places-collection">
        {EVENT_CARD_PLACES_IN_COLLECTION.before}
        <Link href={`/collections/${collection.slug}`}>{collection.title}</Link>
        {EVENT_CARD_PLACES_IN_COLLECTION.after}
      </p>
    );
  }

  return null;
}

// Miejsce oznaczone (kult, pamięć, teren wojskowy) w kolekcji z trwającym wydarzeniem: jedno
// zdanie zamiast paska, a pod nim (R14) gdzie karta jest, albo — dla właściciela karty — że już ją
// ma (R13). Zdanie miejsca zamkniętego nie ma dopisku.
export function EventPlaceExcluded({
  sentence,
  followUp = null,
  heldHref = MY_CARDS_PATH,
}: Readonly<{ sentence: string; followUp?: ExcludedFollowUp | null; heldHref?: string }>) {
  return (
    <div className={styles.excluded} data-testid="event-place-excluded">
      <p className={styles.excludedSentence}>{sentence}</p>
      {followUp === null ? null : followUp.held ? (
        <p className={styles.excludedSentence} data-testid="event-excluded-held">
          {EVENT_HELD_SENTENCE}{" "}
          <Link href={heldHref} data-testid="event-held-link">
            {EVENT_HELD_LINK_LABEL}
          </Link>
        </p>
      ) : (
        <CardPlacesRow
          cardPlaces={followUp.cardPlaces}
          collection={followUp.collection}
          slug={followUp.linkSlug}
        />
      )}
    </div>
  );
}
