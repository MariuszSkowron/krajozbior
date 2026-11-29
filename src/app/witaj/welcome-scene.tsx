"use client";

import { useState } from "react";

import type { LegendaryCardContent } from "@/design-system/components/legendary-card";
import { LegendaryCardReveal } from "@/design-system/components/legendary-card-reveal";
import { WELCOME_TEXTS } from "@/features/welcome/domain/welcome-card";

import styles from "./welcome.module.css";

// Scena odsłonięcia karty powitalnej. „Pomiń” jest zwykłym odnośnikiem w HTML z serwera, więc
// działa także bez JavaScriptu (wtedy zasłona jest nieaktywna, a odnośnik prowadzi dalej); po
// odsłonięciu znika, bo pod kartą stoi „Ruszam w drogę”. Oba prowadzą do `destination`.
export function WelcomeScene({
  card,
  destination,
}: Readonly<{ card: LegendaryCardContent; destination: string }>) {
  const [revealed, setRevealed] = useState(false);

  return (
    <div className={`theme-dark ${styles.page}`}>
      <LegendaryCardReveal
        card={card}
        onReveal={() => setRevealed(true)}
        actions={
          <a className={`button button--primary ${styles.go}`} href={destination}>
            {WELCOME_TEXTS.primaryAction}
          </a>
        }
      />
      {revealed ? null : (
        <a className={styles.skip} href={destination}>
          {WELCOME_TEXTS.skip}
        </a>
      )}
    </div>
  );
}
