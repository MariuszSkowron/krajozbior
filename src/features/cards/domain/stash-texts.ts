// Teksty skrytki (E6-4) w jednym miejscu: ekran, komunikat po wizycie i test. Forma „Ty”, jak
// najmniej słów, bez czasowników zakładających płeć. Karta mówi sama za siebie; ekran tylko
// prowadzi do niej i nie dopisuje zachwytów.
export const STASH_PATH = "/my/stash";
/** „Moje kolekcje”, sekcja „Karty legendarne”: tu jest każda karta, zakryta i odsłonięta. */
export const MY_CARDS_PATH = "/my/collections#karty-legendarne";

export const STASH_TEXTS = {
  pageTitle: "Skrytka — Krajozbiór",
  heading: "Skrytka",
  statusSealed: "Do odsłonięcia",
  revealInStash: "Odsłoń w skrytce",
  nextAction: "Następna karta",
  placeAction: "Zobacz miejsce",
  /** Po odsłonięciu: gdzie karta trafiła (T-17). */
  collectionAction: "Zobacz w kolekcji",
  /** Gdy kolekcja karty nie jest publiczna (T-17). */
  myCollectionsAction: "Zobacz w Moich kolekcjach",
  emptyHeading: "Skrytka jest pusta",
  emptyBody: "Kartę legendarną dostaniesz za wizytę na miejscu w czasie wydarzenia.",
  emptyAction: "Zobacz kolekcje",
  /** Konto ma odsłonięte karty, a żadnej do odsłonięcia (T-19). */
  emptyOpenedHeading: "Nie masz kart do odsłonięcia",
  emptyOpenedBody: "Odsłonięte karty są w Moich kolekcjach.",
  emptyOpenedAction: "Moje kolekcje",
  truncated: "Pokazujemy 200 najnowszych kart do odsłonięcia.",
  openFailed:
    "Nie udało się zapisać odsłonięcia. Karta nadal czeka w skrytce. Spróbuj odsłonić ją jeszcze raz.",
} as const;

/** Po odsłonięciu karty scena mówi, gdzie karta trafiła (T-16; tytuł z kopii na karcie). */
export function cardMovedToCollection(collectionTitle: string): string {
  return `Karta trafiła do kolekcji ${collectionTitle}.`;
}

/** Nagłówek listy kart, które jeszcze czekają (T-18). */
export function sealedListHeading(count: number): string {
  return `Do odsłonięcia (${count})`;
}

/** Skrytka od wskazanej karty (R26): zasłona w „Moich kolekcjach” i na stronie kolekcji. */
export function stashPathOfCard(cardId: string): string {
  return `${STASH_PATH}?karta=${cardId}`;
}

// Karty poza skrytką (E6-5): strona kolekcji i „Moje kolekcje”. Zasłona prowadzi do skrytki
// (`STASH_TEXTS.revealInStash`), bo odsłonięcie to scena z fokusem i komunikatem, a nie przycisk
// na stronie kolekcji.
export const CARDS_IN_COLLECTION_TEXTS = {
  collectionHeading: "Twoje karty z tej kolekcji",
  myCollectionsHeading: "Karty legendarne",
  /** Znak na kafelku miejsca, w którym karta powstała (tekst, nie sam kolor: WCAG 1.4.1). */
  placeMark: "Karta legendarna",
} as const;

/** Profil, panel „Skrytka”: odnośnik do odsłoniętych kart w „Moich kolekcjach” (T-27, PW-3). */
export function openedCardsLink(count: number): string {
  return `Zobacz karty legendarne (${count})`;
}

/** „Moje kolekcje”: zasłonięte karty nie wchodzą do rzędu, więc jedno zdanie liczy je i prowadzi do skrytki. */
export function sealedCardsNote(count: number): string {
  return `Do odsłonięcia: ${count}`;
}

/** Nazwa grupy ze sceną karty, na którą trafia fokus po wyborze karty z listy. */
export function stashSceneLabel(eventName: string): string {
  return `Karta: ${eventName}`;
}
