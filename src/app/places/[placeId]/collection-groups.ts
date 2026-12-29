// Podział kolekcji miejsca po wizycie: „Twoje kolekcje z tym miejscem” to kolekcje zapisane przez
// odkrywcę (z postępem i celem), „Kolekcje z tym miejscem” to pozostałe. Żadna kolekcja nie stoi
// w obu grupach.
export function splitPlaceCollections<T extends Readonly<{ id: string }>>(
  collections: readonly T[],
  savedIds: ReadonlySet<string>,
): Readonly<{ yours: readonly T[]; others: readonly T[] }> {
  return {
    yours: collections.filter(({ id }) => savedIds.has(id)),
    others: collections.filter(({ id }) => !savedIds.has(id)),
  };
}
