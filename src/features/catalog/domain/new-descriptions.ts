// „Nowe opisy” na Starcie (docs#129): które miejsca z nowym opisem pokazać danego dnia. Czyste
// funkcje, bez odczytów. Cała paczka opisów ma jedną datę wgrania, więc „trzy najnowsze” byłyby
// przez miesiąc te same; dlatego trójka przesuwa się co dzień po większej puli.

/** Miejsce jest nowością przez tyle dni od pierwszego opisu ze źródłami. */
export const NEW_DESCRIPTIONS_DAYS = 30;
/** Najwyżej tyle miejsc w sekcji. */
export const NEW_DESCRIPTIONS_LIMIT = 3;
// Pula bierze całe dni wgrania, od najnowszego, aż zbierze się co najmniej tyle miejsc.
const POOL_MIN = 6;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Początek okna „Nowych opisów” liczony od `now` (dni po 24 godziny, wystarcza do listy). */
export function newDescriptionsSince(now: Date): Date {
  return new Date(now.getTime() - NEW_DESCRIPTIONS_DAYS * DAY_MS);
}

/**
 * Miejsca pokazywane w dniu `day` (`YYYY-MM-DD`, dzień w Polsce) spośród `candidates`, czyli
 * wszystkich miejsc z okna; `addedOn` to dzień ich opisu. Pula stoi po id, a pokazywane są trzy od
 * pozycji (numer dnia × 3) mod rozmiar puli, po końcu listy od początku. Ten sam wynik dla tego
 * samego dnia i tych samych kandydatów; do trzech miejsc pokazują się wszystkie.
 */
export function pickNewDescriptions<T extends Readonly<{ id: string; addedOn: string }>>(
  candidates: readonly T[],
  day: string,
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

  if (pool.length <= NEW_DESCRIPTIONS_LIMIT) {
    return pool;
  }

  const start = ((Date.parse(day) / DAY_MS) * NEW_DESCRIPTIONS_LIMIT) % pool.length;

  return Array.from(
    { length: NEW_DESCRIPTIONS_LIMIT },
    (_, index) => pool[(start + index) % pool.length] as T,
  );
}
