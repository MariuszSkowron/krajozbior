import type { EventBarModel } from "@/features/events/domain/event-notice";

import styles from "./event-bar.module.css";

// Pasek wydarzenia z kartą specjalną na stronie kolekcji i miejsca (E6-S5, spec E6 5.4). Etykieta
// stoi w osobnej linii nad nazwą i czasem (na 320 px zawija się do dwóch linii, bez skrótu), pod
// nią zdania w kolejności z domeny. Zwykła treść strony, nie komunikat na żywo. Nazwa stanu jest
// tekstem, nie kolorem.
export function EventBars({ bars }: Readonly<{ bars: readonly EventBarModel[] }>) {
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
          {bar.lines.map((line) => (
            <p key={line} className={styles.line}>
              {line}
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
