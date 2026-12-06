// "Co dalej" po wizycie: które miejsce kolekcji odkrywca ma odwiedzić następne i jak to powiedzieć.
// Czyste funkcje, bez odczytów. Miejsca i położenia są publiczne (jak na stronie kolekcji);
// położenie urządzenia odkrywcy nie bierze w tym udziału: liczymy od miejsca właśnie odwiedzonego.

import { formatNearbyDistance } from "@/features/catalog/domain/nearby";
import { closedBadge, closedUntil } from "@/features/catalog/domain/place-availability";

export type NextPlaceCandidate = Readonly<{
  id: string;
  name: string;
  position: number;
  latitude: number;
  longitude: number;
  /** Last day of a temporary closure ("YYYY-MM-DD"), or `null`; may be in the past. */
  unavailableUntil: string | null;
}>;

/** A next goal; `closedUntil` is set only when the place is closed today. */
export type NextGoal = Readonly<{ id: string; name: string; closedUntil: string | null }>;

const EARTH_RADIUS_KM = 6371.0088;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

function distanceKm(
  from: Readonly<{ latitude: number; longitude: number }>,
  to: Readonly<{ latitude: number; longitude: number }>,
): number {
  const dLat = radians(to.latitude - from.latitude);
  const dLon = radians(to.longitude - from.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(from.latitude)) * Math.cos(radians(to.latitude)) * Math.sin(dLon / 2) ** 2;

  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Następne miejsce kolekcji: najbliższe nieodwiedzone od miejsca `from` (równe odległości
 * rozstrzyga numer na liście). Bez `from` pierwsze nieodwiedzone z listy. Miejsce tymczasowo
 * zamknięte w dniu `today` (dzień w Polsce) wybierane jest tylko wtedy, gdy innych nieodwiedzonych
 * brak: wtedy to, które otwiera się najwcześniej, a wynik niesie dzień końca zamknięcia. Gdy wszystkie miejsca są odwiedzone, `null`.
 */
export function nextPlaceToVisit(
  places: readonly NextPlaceCandidate[],
  visitedIds: ReadonlySet<string>,
  from: Readonly<{ latitude: number; longitude: number }> | null,
  today: string,
): Readonly<NextGoal & { km: number | null }> | null {
  const unvisited = places.filter((place) => !visitedIds.has(place.id));
  const open = unvisited.filter((place) => closedUntil(place.unavailableUntil, today) === null);
  const pool = open.length > 0 ? open : unvisited;

  if (pool.length === 0) {
    return null;
  }

  // Only closed places are left: the one that opens first comes first, then the nearest one.
  const opensFirst = (a: NextPlaceCandidate, b: NextPlaceCandidate) =>
    open.length > 0 ? 0 : a.unavailableUntil!.localeCompare(b.unavailableUntil!);
  const ranked = [...pool].sort(
    (a, b) =>
      opensFirst(a, b) ||
      (from === null ? 0 : distanceKm(from, a) - distanceKm(from, b)) ||
      a.position - b.position,
  );
  const next = ranked[0]!;

  return {
    id: next.id,
    name: next.name,
    closedUntil: closedUntil(next.unavailableUntil, today),
    km: from === null ? null : distanceKm(from, next),
  };
}

/**
 * Kolejny cel na Starcie po wizycie: ta sama reguła co na stronie miejsca (najbliższe nieodwiedzone
 * niezamknięte miejsce), liczona od miejsca ostatniej wizyty w kolekcji. Gdy tego miejsca nie ma
 * na liście, pierwsze nieodwiedzone z listy.
 */
export function nextGoalFromLastVisit(
  places: readonly NextPlaceCandidate[],
  visitedIds: ReadonlySet<string>,
  lastVisitedId: string,
  today: string,
): NextGoal | null {
  const from = places.find((place) => place.id === lastVisitedId) ?? null;
  const next = nextPlaceToVisit(places, visitedIds, from, today);

  return next === null ? null : { id: next.id, name: next.name, closedUntil: next.closedUntil };
}

/** Do tylu kilometrów (włącznie) następny cel to „blisko”. */
export const NEXT_GOAL_NEAR_KM = 15;

/**
 * Zdanie o kolejnym celu dzielone wokół nazwy miejsca (nazwa jest linkiem): do 15 km włącznie
 * „Kolejny cel jest blisko: X”, dalej „Kolejny cel: X, 42 km” (bez „stąd”: po wizycie z przeszłości
 * odległość liczy się od miejsca wizyty). Bez znanej odległości „Kolejny cel: X”.
 */
export function nextGoalParts(
  km: number | null,
  closed: string | null = null,
): Readonly<{ lead: string; trail: string }> {
  // A closed place is named only when nothing else is left: the note says until when.
  const note = closed === null ? "" : `. ${closedBadge(closed)}`;

  // The rounded distance decides, so „15 km” is never written beside the threshold.
  if (km !== null && Math.round(km) <= NEXT_GOAL_NEAR_KM) {
    // Next to the note about the closure „jest blisko” would sound like an invitation.
    return { lead: closed === null ? "Kolejny cel jest blisko:" : "Kolejny cel:", trail: note };
  }

  return {
    lead: "Kolejny cel:",
    trail: `${km === null ? "" : `, ${formatNearbyDistance(km)}`}${note}`,
  };
}

/** Komunikat tuż po zapisanej wizycie: z nazwą miejsca, a bez niej zdanie ogólne. */
export function visitRecordedText(placeName: string | undefined): string {
  return `${placeName === undefined || placeName === "" ? "To miejsce" : placeName} jest w Twoim albumie.`;
}
