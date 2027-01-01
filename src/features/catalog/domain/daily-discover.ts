// „Kolekcje do odkrycia” na Starcie: dwanaście kart, codziennie inne, tego samego dnia te same dla
// wszystkich. Czysta funkcja, bez odczytów; dzień (`warsawToday`) podaje wołający.

import type { CollectionKind } from "./collection";
import { fnv1a } from "./fnv1a";

/** Na stronie na zmianę: dwie krainy i jedna kolekcja tematyczna (razem osiem i cztery). */
export const DAILY_LANDS = 8;
export const DAILY_THEMES = 4;

type Discoverable = Readonly<{ id: string; slug: string; kind: CollectionKind }>;

// Kolejność dnia. Skrót z `data + id` (w tej kolejności: przy `id + data` zestaw prawie się nie
// zmienia).
function ofDay<T extends Discoverable>(all: readonly T[], day: string): T[] {
  return all
    .map((item) => ({ item, key: fnv1a(day + item.id) }))
    .sort((a, b) => a.key - b.key)
    .map(({ item }) => item);
}

// Osiem krain i cztery tematyczne; gdy jednego rodzaju brakuje, miejsca zajmuje drugi.
function pick<T extends Discoverable>(candidates: readonly T[], day: string): T[] {
  const total = DAILY_LANDS + DAILY_THEMES;
  const lands = ofDay(
    candidates.filter(({ kind }) => kind === "land"),
    day,
  );
  const themes = ofDay(
    candidates.filter(({ kind }) => kind === "theme"),
    day,
  );
  const themeCount = Math.min(themes.length, Math.max(DAILY_THEMES, total - lands.length));
  const chosenLands = lands.slice(0, total - themeCount);
  const chosenThemes = themes.slice(0, themeCount);
  const result: T[] = [];

  while (chosenLands.length > 0 || chosenThemes.length > 0) {
    result.push(...chosenLands.splice(0, 2), ...chosenThemes.splice(0, 1));
  }

  return result;
}

/**
 * - `shown`: the cards of the day, picked from the collections that are not shown as new; when that
 *   would leave nothing, from all of them (the page never shows one collection twice).
 * - `rest`: what the button "Pokaż najbliższe" may pick from besides `shown` (the page sends it to
 *   the browser, so `shown` is not sent twice). The collections shown as new stay out when enough
 *   others are left to fill the section, so a click does not bring a duplicate back.
 */
export function dailyDiscover<T extends Discoverable>(
  all: readonly T[],
  shownAsNew: ReadonlySet<string>,
  day: string,
): Readonly<{ shown: readonly T[]; rest: readonly T[] }> {
  const notNew = all.filter(({ slug }) => !shownAsNew.has(slug));
  const shown = pick(notNew.length > 0 ? notNew : all, day);
  const pool = notNew.length >= DAILY_LANDS + DAILY_THEMES ? notNew : all;
  const shownSlugs = new Set(shown.map(({ slug }) => slug));

  return { shown, rest: pool.filter(({ slug }) => !shownSlugs.has(slug)) };
}
