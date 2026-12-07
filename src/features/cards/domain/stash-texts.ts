// Teksty skrytki (E6-4) w jednym miejscu: ekran, komunikat po wizycie i test. Forma „Ty”, jak
// najmniej słów, bez czasowników zakładających płeć. Karta mówi sama za siebie; ekran tylko
// prowadzi do niej i nie dopisuje zachwytów.
export const STASH_PATH = "/my/stash";

export const STASH_TEXTS = {
  pageTitle: "Skrytka — Krajozbiór",
  heading: "Skrytka",
  listHeading: "Twoje karty",
  statusSealed: "Do odsłonięcia",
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

/** Nazwa grupy ze sceną karty, na którą trafia fokus po wyborze karty z listy. */
export function stashSceneLabel(eventName: string): string {
  return `Karta: ${eventName}`;
}
