// Teksty skrytki (E6-4) w jednym miejscu: ekran, komunikat po wizycie i test. Forma „Ty”, jak
// najmniej słów, bez czasowników zakładających płeć. Karta mówi sama za siebie; ekran tylko
// prowadzi do niej i nie dopisuje zachwytów.
export const STASH_PATH = "/my/stash";

export const STASH_TEXTS = {
  pageTitle: "Skrytka — Krajozbiór",
  heading: "Skrytka",
  listHeading: "Twoje karty",
  statusSealed: "Do odsłonięcia",
  statusOpened: "Odsłonięta",
  revealAction: "Odsłoń",
  showAction: "Pokaż",
  nextAction: "Następna karta",
  placeAction: "Zobacz miejsce",
  emptyHeading: "Skrytka jest pusta",
  emptyBody:
    "Kartę legendarną dostaniesz za wizytę na miejscu podczas wydarzenia z kartą specjalną.",
  emptyAction: "Zobacz kolekcje",
  truncated: "Pokazujemy 200 najnowszych kart.",
  openFailed: "Nie zapisaliśmy odsłonięcia. Karta nadal czeka w skrytce.",
  visitLink: "Otwórz skrytkę",
} as const;

/** „Karta, Noc Muzeów, Muzeum Miasta, do odsłonięcia”: nazwa przycisku w liście (czytnik ekranu). */
export function stashItemLabel(
  card: Readonly<{ eventName: string; placeName: string; opened: boolean }>,
): string {
  const action = card.opened ? STASH_TEXTS.showAction : STASH_TEXTS.revealAction;

  return `${action}: ${card.eventName}, ${card.placeName}`;
}
