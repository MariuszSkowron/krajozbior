// Wykaz zmian w wersji 1.2 regulaminu i polityki prywatności, pokazywany na ekranie „Zanim
// zaczniesz” kontom, które przyjęły wcześniejszą wersję (regulamin rozdz. 14 ust. 2). Treść
// idzie za tekstem w regulamin.ts i polityka-prywatnosci.ts; przy kolejnej wersji zastępujemy
// listę nową. Konto bez wcześniejszej akceptacji (nowe) wykazu nie widzi.
const TERMS_CHANGES_1_2: readonly string[] = [
  "Karta legendarna to pamiątka: nie dowodzi, że ktoś był w miejscu, i nie może być warunkiem żadnej nagrody.",
  "Kurator nie uzależnia nagród od karty ani od wizyty w serwisie i nie wspomina o nagrodach w serwisie. Za naruszenie możemy odwołać wydarzenie albo odebrać uprawnienia.",
  "Kartę przyznaje serwis automatycznie, za wizytę na miejscu w czasie wydarzenia. Nie powstanie, gdy przekroczysz dzienny limit albo gdy podróż między wizytami byłaby niemożliwa; wizyta i tak zostanie zapisana.",
  "Kartę przyznaną przez błąd możemy cofnąć. Karta przyznana zgodnie z zasadami zostaje u Ciebie, nawet gdy wydarzenie odwołano.",
  "O zmianach w regulaminie informujemy w serwisie, bez e-maila. Polityka prywatności opisuje karty, ich usuwanie razem z kontem i kopię danych.",
];

/** Wykaz zmian dla konta: pusty, gdy konto nie przyjęło wcześniej żadnej wersji regulaminu. */
export function termsChangesFor(acceptedBefore: boolean): readonly string[] {
  return acceptedBefore ? TERMS_CHANGES_1_2 : [];
}
