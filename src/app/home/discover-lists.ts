// Which collections go to "Kolekcje do odkrycia" and which only to the button "Pokaż najbliższe".
// Pure, so the page stays thin and the split is tested without rendering.

type WithSlug = Readonly<{ slug: string }>;

/**
 * - `shown`: the first `limit` of the collections that are not shown as new; when that would leave
 *   nothing, of all of them (the page never shows one collection twice).
 * - `rest`: what the button may pick from besides `shown` (the page sends it to the browser, so
 *   `shown` is not sent twice). The collections shown as new stay out when at least `limit` others
 *   are left, so a click does not bring a duplicate back; with fewer the whole list is the pool.
 */
export function discoverLists<T extends WithSlug>(
  all: readonly T[],
  shownAsNew: ReadonlySet<string>,
  limit: number,
): Readonly<{ shown: readonly T[]; rest: readonly T[] }> {
  const notNew = all.filter(({ slug }) => !shownAsNew.has(slug));
  const shown = (notNew.length > 0 ? notNew : all).slice(0, limit);
  const pool = notNew.length >= limit ? notNew : all;
  const shownSlugs = new Set(shown.map(({ slug }) => slug));

  return { shown, rest: pool.filter(({ slug }) => !shownSlugs.has(slug)) };
}
