import Link from "next/link";

import { LegendaryCard } from "@/design-system/components/legendary-card";
import { LegendaryEmblem } from "@/design-system/components/legendary-emblems";
import { STASH_TEXTS, stashPathOfCard } from "@/features/cards/domain/stash-texts";

import { cardContent, type CardView } from "./card-view";
import styles from "./cards-shelf.module.css";

// Karty odkrywcy w rzędzie: odsłonięte jako `LegendaryCard` (zawsze nocna), nieodsłonięte jako
// zakryta zasłona z emblematem kategorii, nazwą wydarzenia i odnośnikiem do skrytki. Ekran nigdy
// nie odsłania karty i nie woła `POST …/open`: odsłonięcie to scena w skrytce (E6-S3). Zasłona
// nie ma zdjęcia ani daty, więc nie zdradza więcej niż skrytka. Strona, która renderuje ten
// komponent, sama pilnuje, że dostaje go tylko właściciel kart (dane PRIV).
export function CardsShelf({
  cards,
  headingLevel = 3,
}: Readonly<{ cards: readonly CardView[]; headingLevel?: 2 | 3 | 4 }>) {
  const Heading = `h${headingLevel}` as const;

  return (
    <ul className={styles.shelf}>
      {cards.map((card) => (
        <li key={card.id} className={styles.item} data-testid="shelf-card">
          {card.opened ? (
            <LegendaryCard {...cardContent(card)} headingLevel={headingLevel} />
          ) : (
            <div className={styles.sealed} data-testid="shelf-card-sealed">
              <span className={`theme-dark ${styles.emblem}`} aria-hidden="true">
                <LegendaryEmblem category={card.category} />
              </span>
              <div className={styles.sealedText}>
                <Heading className={styles.sealedName}>{card.eventName}</Heading>
              </div>
              <Link
                className={`button button--outline ${styles.sealedLink}`}
                href={stashPathOfCard(card.id)}
                aria-label={`${STASH_TEXTS.revealInStash}: ${card.eventName}`}
              >
                {STASH_TEXTS.revealInStash}
              </Link>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
