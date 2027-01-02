// The text of `/llms.txt` (SEO PR-D): a short description of the site for AI assistants, in the
// Markdown shape of the llmstxt.org proposal. The addresses are absolute and come from the caller
// (the route reads the setting at run time, like `robots.txt`).

/** The pages listed here exist and are public (a guest sees them). */
export function llmsText(origin: string): string {
  return `# Krajozbiór

> Krajozbiór to 89 krain Polski i własna mapa odkrywcy: kraina po krainie, z miejscami, które znasz, i tymi, które dopiero poznasz. Gotowe kolekcje zamków, cerkwi, synagog, wież, rezerwatów i innych miejsc przygotowuje redakcja serwisu. Odkrywcy zapisują kolekcje i potwierdzają wizyty na miejscu.

Krajozbiór nie jest nawigacją, geocachingiem ani przewodnikiem po opuszczonych miejscach.

Dane o miejscach pochodzą z Wikidanych, rejestru zabytków Narodowego Instytutu Dziedzictwa, Wikipedii i OpenStreetMap, a zdjęcia z Wikimedia Commons (źródło i licencja przy każdym miejscu).
Nie zgadzamy się na pobieranie treści serwisu do trenowania modeli AI (regulamin, rozdział 11 ust. 3; zastrzeżenie także w ${origin}/.well-known/tdmrep.json). Nie dotyczy to danych na otwartych licencjach, np. z OpenStreetMap i Wikimedia Commons. Treści można cytować z odnośnikiem do strony.

## Najważniejsze strony

- [Wszystkie kolekcje](${origin}/search): krainy i kolekcje tematyczne
- [Aktualności i wydarzenia](${origin}/news)
- [Źródła danych i licencje](${origin}/zrodla)
- [O Krajozbiorze](${origin}/o-krajozbiorze)
- [Najważniejsze zasady](${origin}/zasady)
- [Regulamin](${origin}/regulamin)

## Mapa witryny

- [sitemap.xml](${origin}/sitemap.xml): wszystkie publiczne kolekcje, miejsca i aktualności
`;
}
