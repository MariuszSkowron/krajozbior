// Teksty skrytki (E6-4) w jednym miejscu: ekran, komunikat po wizycie i test. Forma „Ty”, jak
// najmniej słów, bez czasowników zakładających płeć. Karta mówi sama za siebie; ekran tylko
// prowadzi do niej i nie dopisuje zachwytów.
export const STASH_PATH = "/my/stash";
/** „Moje kolekcje”, sekcja „Karty legendarne”: tu jest każda karta, zakryta i odsłonięta. */
export const MY_CARDS_PATH = "/my/collections#karty-legendarne";

export const STASH_TEXTS = {
  pageTitle: "Skrytka — Krajozbiór",
  heading: "Skrytka",
  listHeading: "Twoje karty",
  statusSealed: "Do odsłonięcia",
  revealInStash: "Odsłoń w skrytce",
  nextAction: "Następna karta",
  placeAction: "Zobacz miejsce",
  emptyHeading: "Skrytka jest pusta",
  emptyBody: "Kartę legendarną dostaniesz za wizytę na miejscu w czasie wydarzenia.",
  emptyAction: "Zobacz kolekcje",
  truncated: "Pokazujemy 200 najnowszych kart.",
  openFailed:
    "Nie udało się zapisać odsłonięcia. Karta nadal czeka w skrytce. Spróbuj odsłonić ją jeszcze raz.",
  visitLink: "Otwórz skrytkę",
} as const;

// Karty poza skrytką (E6-5): strona kolekcji i „Moje kolekcje”. Zasłona prowadzi do skrytki
// (`STASH_TEXTS.revealInStash`), bo odsłonięcie to scena z fokusem i komunikatem, a nie przycisk
// na stronie kolekcji.
export const CARDS_IN_COLLECTION_TEXTS = {
  collectionHeading: "Twoje karty z tej kolekcji",
  myCollectionsHeading: "Karty legendarne",
  /** Znak na kafelku miejsca, w którym karta powstała (tekst, nie sam kolor: WCAG 1.4.1). */
  placeMark: "Karta legendarna",
} as const;

/** „Moje kolekcje”: zasłonięte karty nie wchodzą do rzędu, więc jedno zdanie liczy je i prowadzi do skrytki. */
export function sealedCardsNote(count: number): string {
  return `Do odsłonięcia: ${count}`;
}

/** Nazwa grupy ze sceną karty, na którą trafia fokus po wyborze karty z listy. */
export function stashSceneLabel(eventName: string): string {
  return `Karta: ${eventName}`;
}
