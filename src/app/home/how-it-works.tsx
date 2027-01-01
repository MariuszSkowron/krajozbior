import Link from "next/link";

import styles from "./how-it-works.module.css";

const STEPS = [
  "Wybierz swoją małą ojczyznę. Krainę, w której mieszkasz, z której pochodzisz albo do której Cię ciągnie.",
  "Ruszaj. Sprawdź, co to za miejsce, i wyznacz trasę w Mapach Google.",
  "Zapisz wizytę. Telefon potwierdzi, że jesteś na miejscu, a data zostanie w Twoim albumie.",
];

/** „Jak to działa” na Starcie gościa: trzy kroki i jedno zdanie o różnicy. */
export function HowItWorks() {
  return (
    <section className={styles.section} aria-labelledby="jak-title">
      <h2 id="jak-title">Jak to działa</h2>
      <ol className={styles.steps}>
        {STEPS.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <p>Masz za sobą lata wycieczek? Dodaj też dawne wizyty.</p>
      <p>Mapy doprowadzą Cię na miejsce. Tutaj zostaje to, po co się jechało.</p>
      <Link className={styles.link} href="/o-krajozbiorze">
        O Krajozbiorze
      </Link>
    </section>
  );
}
