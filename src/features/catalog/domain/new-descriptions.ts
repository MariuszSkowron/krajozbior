// „Nowe opisy” na Starcie (sekcja „Co kryją te miejsca”): które miejsca z nowym opisem pokazać danego dnia. Czyste
// funkcje, bez odczytów. Cała paczka opisów ma jedną datę wgrania, więc „trzy najnowsze” byłyby
// przez miesiąc te same; dlatego trójka przesuwa się co dzień po większej puli.

/** Miejsce jest nowością przez tyle dni od pierwszego opisu ze źródłami. */
export const NEW_DESCRIPTIONS_DAYS = 30;
/** Najwyżej tyle miejsc w sekcji. */
export const NEW_DESCRIPTIONS_LIMIT = 3;
// Pula bierze całe dni wgrania, od najnowszego, aż zbierze się co najmniej tyle miejsc.
const POOL_MIN = 6;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Pierwszy dzień okna „Nowych opisów” (`YYYY-MM-DD`) dla dnia `today` w Polsce. Okno liczy się
 * pełnymi dniami, więc miejsce nie wypada z niego w ciągu dnia, a zmiana czasu nic nie przesuwa.
 */
export function newDescriptionsSince(today: string): string {
  return new Date(Date.parse(today) - NEW_DESCRIPTIONS_DAYS * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Miejsca pokazywane w dniu `day` (`YYYY-MM-DD`, dzień w Polsce) spośród `candidates`, czyli
 * wszystkich miejsc z okna; `addedOn` to dzień ich opisu. Pula stoi po id, a pokazywane są trzy od
 * pozycji (numer dnia × 3) mod rozmiar puli, po końcu listy od początku. Miejsce `excludeId` jest
 * pomijane dopiero przy braniu tych trzech: liczy się do puli i pozycji startowej, więc to, które
 * to miejsce, nie przestawia całej trójki. Ten sam wynik dla tego samego dnia, kandydatów i
 * pominiętego miejsca; gdy poza nim są najwyżej trzy, pokazują się wszystkie.
 */
export function pickNewDescriptions<T extends Readonly<{ id: string; addedOn: string }>>(
  candidates: readonly T[],
  day: string,
  excludeId: string | null,
): T[] {
  const newestFirst = [...candidates].sort((a, b) => b.addedOn.localeCompare(a.addedOn));
  const pool: T[] = [];

  for (const candidate of newestFirst) {
    if (pool.length >= POOL_MIN && candidate.addedOn !== pool.at(-1)?.addedOn) {
      break;
    }

    pool.push(candidate);
  }

  pool.sort((a, b) => a.id.localeCompare(b.id));

  // Do trzech miejsc nie ma czego przesuwać: stoją po id, bez względu na dzień.
  const start =
    pool.length <= NEW_DESCRIPTIONS_LIMIT
      ? 0
      : ((Date.parse(day) / DAY_MS) * NEW_DESCRIPTIONS_LIMIT) % pool.length;

  return [...pool.slice(start), ...pool.slice(0, start)]
    .filter(({ id }) => id !== excludeId)
    .slice(0, NEW_DESCRIPTIONS_LIMIT);
}
