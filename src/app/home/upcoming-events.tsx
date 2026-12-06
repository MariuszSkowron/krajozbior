import Link from "next/link";

import {
  EVENT_STAY_SIGNED_IN_SENTENCE,
  HOME_EVENTS_HEADING,
  type HomeEventItem,
} from "@/features/events/domain/event-notice";

import barStyles from "../event-notice/event-bar.module.css";
import styles from "./home-sections.module.css";

// Zapowiedź wydarzeń z kartą specjalną na Starcie (E6-S5, E6-Q8 A): tylko dla zalogowanego, tylko
// z jego zapisanych kolekcji, wydarzenia trwające albo zaczynające się w ciągu 7 dni. Fakty:
// nazwa, kiedy, w której kolekcji; bez odliczania i bez „ostatniej szansy”. Bez wydarzeń sekcji nie
// ma (`null` także po nieudanym odczycie).
export function UpcomingEvents({ items }: Readonly<{ items: readonly HomeEventItem[] | null }>) {
  if (items === null || items.length === 0) {
    return null;
  }

  return (
    <section className={styles.section} aria-labelledby="wydarzenia-title">
      <h2 id="wydarzenia-title">{HOME_EVENTS_HEADING}</h2>
      <ul className={barStyles.list} data-testid="home-events">
        {items.map((item) => (
          <li key={item.id} className={barStyles.bar} data-testid="home-event">
            <p className={barStyles.label}>{item.label}</p>
            <p className={barStyles.title}>
              <strong>{item.name}</strong>, {item.when}
            </p>
            <p className={barStyles.line}>
              Kolekcja:{" "}
              <Link href={`/collections/${item.collectionSlug}`}>{item.collectionTitle}</Link>
            </p>
          </li>
        ))}
      </ul>
      {items.some((item) => item.upcoming) ? <p>{EVENT_STAY_SIGNED_IN_SENTENCE}</p> : null}
    </section>
  );
}
