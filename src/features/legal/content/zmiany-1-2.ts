// Wykaz zmian w wersji 1.2 regulaminu i polityki prywatności, pokazywany na ekranie „Zanim
// zaczniesz” kontom, które przyjęły wcześniejszą wersję (regulamin rozdz. 14 ust. 2). Treść
// idzie za tekstem w regulamin.ts i polityka-prywatnosci.ts; przy kolejnej wersji zastępujemy
// listę nową. Konto bez wcześniejszej akceptacji (nowe) wykazu nie widzi. Założenie: wykaz
// widzi każde konto z jakąkolwiek wcześniejszą akceptacją, także tylko wersji roboczej sprzed 1.1;
// przy kolejnej wersji warto liczyć go od najnowszej przyjętej wersji.
const TERMS_CHANGES_1_2: readonly string[] = [
  "Karta legendarna to pamiątka: nie dowodzi, że ktoś był w miejscu, i nie może być warunkiem żadnej nagrody.",
  "Kurator nie może uzależnić nagrody od karty ani od wizyty zapisanej w serwisie i nie pisze o nagrodach w opisach wydarzeń. Za naruszenie możemy odwołać wydarzenie albo odebrać uprawnienia.",
  "Kartę przyznaje serwis automatycznie, za wizytę na miejscu w czasie wydarzenia. Karta nie powstanie, gdy przekroczysz dzienny limit kart albo gdy z czasu i odległości między wizytami wynika, że taka podróż była niemożliwa; wizyta i tak zostanie zapisana.",
  "Kartę przyznaną przez błąd możemy cofnąć. Karta przyznana zgodnie z zasadami zostaje w Twojej skrytce, nawet gdy kurator odwoła wydarzenie.",
  "O zmianach regulaminu piszemy w serwisie, nie wysyłamy e-maili. Polityka prywatności opisuje teraz karty, ich usuwanie razem z kontem i kopię danych.",
];

/** Wykaz zmian dla konta: pusty, gdy konto nie przyjęło wcześniej żadnej wersji regulaminu. */
export function termsChangesFor(acceptedBefore: boolean): readonly string[] {
  return acceptedBefore ? TERMS_CHANGES_1_2 : [];
}
