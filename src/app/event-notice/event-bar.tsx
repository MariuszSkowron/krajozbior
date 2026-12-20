import Link from "next/link";

import { EVENT_HELD_LINK_LABEL, type EventBarModel } from "@/features/events/domain/event-notice";

import styles from "./event-bar.module.css";

// Pasek wydarzenia z kartą specjalną na stronie kolekcji i miejsca (E6-S5, spec E6 5.4). Etykieta
// stoi w osobnej linii nad nazwą i czasem (na 320 px zawija się do dwóch linii, bez skrótu), pod
// nią opis kuratora (zwykły tekst, React go escapuje) i zdania w kolejności z domeny. Zwykła treść
// strony, nie komunikat na żywo. Nazwa stanu jest tekstem, nie kolorem. Pasek posiadacza karty
// (`held`) kończy zdanie o karcie odnośnikiem „Zobacz kartę”; adres podaje strona (`heldHref`),
// bo zależy od tego, gdzie pasek stoi.
export function EventBars({
  bars,
  heldHref,
}: Readonly<{ bars: readonly EventBarModel[]; heldHref?: string }>) {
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
            <p key={line} className={styles.line}>
              {line}
              {bar.held && index === 0 && heldHref !== undefined ? (
                <>
                  {" "}
                  <Link href={heldHref} data-testid="event-held-link">
                    {EVENT_HELD_LINK_LABEL}
                  </Link>
                </>
              ) : null}
            </p>
          ))}
        </li>
      ))}
    </ul>
  );
}

// Miejsce oznaczone (kult, pamięć, teren wojskowy) w kolekcji z trwającym wydarzeniem: jedno
// zdanie zamiast paska.
export function EventPlaceExcluded({ sentence }: Readonly<{ sentence: string }>) {
  return (
    <p className={styles.excluded} data-testid="event-place-excluded">
      {sentence}
    </p>
  );
}
