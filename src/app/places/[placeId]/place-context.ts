// Kontekst kolekcji na stronie miejsca. Miejsce może należeć do kilku kolekcji; odkrywca, który
// przychodzi ze Startu (baner kolekcji), ma zobaczyć okruszek i licznik tej kolekcji, a nie innej.
// Parametr `kolekcja` niesie slug i jest tylko podpowiedzią: strona używa go wyłącznie wtedy, gdy
// slug jest jedną z kolekcji tego miejsca (porównanie z listą, żadnego przekierowania na adres z
// parametru); nieznana wartość jest ignorowana. Parametr `sprawdz=1` uruchamia sprawdzenie
// położenia od razu po otwarciu strony (ten sam przepływ co „Potwierdzam wizytę”).

export const PLACE_COLLECTION_PARAM = "kolekcja";
export const PLACE_CHECK_PARAM = "sprawdz";

/** Adres miejsca w kontekście kolekcji; z `check` strona od razu sprawdza położenie. */
export function placeHref(
  placeId: string,
  collectionSlug: string,
  options: Readonly<{ check?: boolean }> = {},
): string {
  const query = new URLSearchParams({ [PLACE_COLLECTION_PARAM]: collectionSlug });

  if (options.check === true) {
    query.set(PLACE_CHECK_PARAM, "1");
  }

  return `/places/${placeId}?${query.toString()}`;
}

// Ta sama reguła co przy odczycie kolekcji (public-catalog.ts).
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_SLUG_LENGTH = 80;

/** Slug z parametru `kolekcja`, jeśli w ogóle może być adresem kolekcji; inaczej `undefined`. */
export function contextSlug(param: string | string[] | null | undefined): string | undefined {
  const slug = Array.isArray(param) ? param[0] : param;

  return typeof slug === "string" && slug.length <= MAX_SLUG_LENGTH && SLUG.test(slug)
    ? slug
    : undefined;
}

/** Ścieżka z kolekcją w adresie; bez kolekcji sama ścieżka. */
export function inCollection(path: string, collectionSlug: string | undefined): string {
  return collectionSlug === undefined
    ? path
    : `${path}?${new URLSearchParams({ [PLACE_COLLECTION_PARAM]: collectionSlug }).toString()}`;
}

/**
 * Adres strony miejsca (albo zgłoszenia problemu z nim) z kolekcją z bieżącego adresu, dla
 * elementów po stronie klienta, które znają tylko ścieżkę i parametry: odnośniki logowania
 * w nagłówku i akceptacja regulaminu po założeniu konta. Inne ścieżki bez zmian; to, czy kolekcja
 * należy do miejsca, sprawdza strona miejsca.
 */
export function withPlaceContext(
  path: string,
  params: { get(name: string): string | null },
): string {
  return /^\/places\/[^/?#]+(\/report)?$/.test(path)
    ? inCollection(path, contextSlug(params.get(PLACE_COLLECTION_PARAM)))
    : path;
}

/**
 * Kolekcja do okruszka i licznika: ta z parametru, jeśli należy do miejsca, inaczej pierwsza
 * (alfabetycznie) kolekcja miejsca.
 */
export function pickContextCollection<T extends Readonly<{ slug: string }>>(
  collections: readonly T[],
  param: string | string[] | undefined,
): T | undefined {
  const slug = Array.isArray(param) ? param[0] : param;

  return collections.find((collection) => collection.slug === slug) ?? collections[0];
}

/** Sprawdzenie położenia od razu: tylko dokładnie `sprawdz=1`. */
export function wantsImmediateCheck(param: string | string[] | undefined): boolean {
  return (Array.isArray(param) ? param[0] : param) === "1";
}
