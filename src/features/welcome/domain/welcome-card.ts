import type { LegendaryCardContent } from "@/design-system/components/legendary-card";
import { safeReturnTo } from "@/features/identity/domain/return-to";

// Karta powitalna konta (nic nie jest zapisywane): treść wynika z daty założenia konta, a teksty
// są w tym jednym pliku. Napis „Powitalna” i brak słowa „legendarna” w tekstach pilnuje
// komponent karty (`kind="welcome"`) i jego test.

export const WELCOME_PATH = "/witaj";
export const WELCOME_PARAM = "dalej";

export const WELCOME_TEXTS = {
  pageTitle: "Witaj — Krajozbiór",
  eventName: "Witaj w Krajozbiorze",
  placeName: "Cała Polska przed Tobą",
  collectionTitle: "Karta powitalna",
  primaryAction: "Ruszam w drogę",
  skip: "Pomiń",
} as const;

const dateFormat = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "Europe/Warsaw",
  day: "numeric",
  month: "numeric",
  year: "numeric",
});

/** Karta powitalna konta założonego w podanej chwili (data w czasie polskim, z rokiem). */
export function buildWelcomeCard(createdAt: Date): LegendaryCardContent {
  return {
    kind: "welcome",
    category: "krajozbior",
    eventName: WELCOME_TEXTS.eventName,
    placeName: WELCOME_TEXTS.placeName,
    collectionTitle: WELCOME_TEXTS.collectionTitle,
    dateLabel: dateFormat.format(createdAt),
  };
}

/**
 * Dokąd prowadzi „Pomiń” i „Ruszam w drogę”: bezpieczna ścieżka z serwisu. Parametr podany
 * jako tablica albo nie-tekst daje `/`; ścieżka samej sceny też, żeby nie krążyć w kółko.
 */
export function welcomeDestination(value: unknown): string {
  const path = safeReturnTo(value);

  return path === WELCOME_PATH || path.startsWith(`${WELCOME_PATH}?`) ? "/" : path;
}

/** Adres sceny po pierwszej akceptacji: cel przechodzi przez `safeReturnTo` i kodowanie. */
export function welcomePath(returnTo: unknown): string {
  return `${WELCOME_PATH}?${WELCOME_PARAM}=${encodeURIComponent(welcomeDestination(returnTo))}`;
}
