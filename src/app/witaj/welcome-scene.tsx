"use client";

import { useState } from "react";

import type { LegendaryCardContent } from "@/design-system/components/legendary-card";
import { LegendaryCardReveal } from "@/design-system/components/legendary-card-reveal";
import { WELCOME_TEXTS } from "@/features/welcome/domain/welcome-card";

import styles from "./welcome.module.css";

// Scena odsłonięcia karty powitalnej. „Pomiń” jest zwykłym odnośnikiem w HTML z serwera, więc
// działa także bez JavaScriptu (wtedy zasłona jest nieaktywna, a odnośnik prowadzi dalej). Stoi
// nad sceną, żeby na niskim telefonie nie chował się pod dolnym paskiem menu; po odsłonięciu
// jest ukryty (miejsce zostaje, więc karta się nie przesuwa), bo pod kartą stoi „Ruszam w drogę”.
// Oba prowadzą do `destination`.
export function WelcomeScene({
  card,
  destination,
}: Readonly<{ card: LegendaryCardContent; destination: string }>) {
  const [revealed, setRevealed] = useState(false);

  return (
    <div className={styles.page}>
      <a className={`${styles.skip} ${revealed ? styles.skipGone : ""}`} href={destination}>
        {WELCOME_TEXTS.skip}
      </a>
      <LegendaryCardReveal
        card={card}
        onReveal={() => setRevealed(true)}
        actions={
          <a className={`button button--primary ${styles.go}`} href={destination}>
            {WELCOME_TEXTS.primaryAction}
          </a>
        }
      />
    </div>
  );
}
