import Link from "next/link";

import { SIGNUP_PATH } from "@/features/identity/domain/login-entry";

import styles from "./how-it-works.module.css";

// Każdy krok: początek wyróżniony i reszta zdania.
const STEPS = [
  [
    "Wybierz swoją krainę:",
    "tę, w której mieszkasz, z której pochodzisz albo do której Cię ciągnie.",
  ],
  ["Wybierz miejsce i ruszaj.", "Trasę wyznaczysz w Mapach Google."],
  [
    "Potwierdź wizytę.",
    "Telefon sprawdzi, czy jesteś na miejscu, a data zostanie w Twoim albumie.",
  ],
] as const;

/** „Jak to działa” na Starcie gościa: trzy kroki i krótko o różnicy wobec map. */
export function HowItWorks() {
  return (
    <section className={styles.section} aria-labelledby="jak-title">
      <h2 id="jak-title">Jak to działa</h2>
      <ol className={styles.steps}>
        {STEPS.map(([lead, rest]) => (
          <li key={lead}>
            <strong>{lead}</strong> {rest}
          </li>
        ))}
      </ol>
      <p>
        Masz za sobą lata wycieczek? <Link href={SIGNUP_PATH}>Załóż konto</Link> i dodaj też dawne
        wizyty.
      </p>
      <p>Mapy Google doprowadzą Cię na miejsce. Ślad po wizycie zostanie tutaj.</p>
      <Link className={styles.link} href="/o-krajozbiorze">
        O Krajozbiorze
      </Link>
    </section>
  );
}
