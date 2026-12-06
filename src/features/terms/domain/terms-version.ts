// Wersja regulaminu, którą odkrywca akceptuje na ekranie „Zanim zaczniesz” (E11-Q4 A).
// Zmiana tej wartości (nowy regulamin) sprawia, że każde konto zobaczy ekran akceptacji
// przy następnym wejściu. Musi zgadzać się z numerem wersji regulaminu na stronie
// `/regulamin` (test w tests/features/legal). Wersja 1.2 obowiązuje od wdrożenia: nie przełącza się
// sama, więc numer i data zmieniają się razem z wdrożeniem. Wersja 1.1 (pierwsza obowiązująca)
// jest dostępna pod `/regulamin/1.1`.
export const CURRENT_TERMS_VERSION = "1.2";

// Data wejścia w życie bieżącej wersji, pokazywana przy polu akceptacji i na stronach prawnych.
// TYMCZASOWO: data wdrożenia 1.2 do potwierdzenia przez orkiestratora przed wdrożeniem.
export const TERMS_EFFECTIVE_DATE = "7 grudnia 2026 r.";

// Pierwsza obowiązująca wersja (1.1). Regulamin i polityka prywatności mają jej tekst pod stałym
// adresem (regulamin rozdz. 16 ust. 1, polityka pkt 15); najważniejsze zasady, oświadczenie
// o zdjęciach i umowa powierzenia nie zmieniły się w 1.2 i zostają przy tej wersji.
export const FIRST_TERMS_VERSION = "1.1";
export const FIRST_TERMS_EFFECTIVE_DATE = "28 listopada 2026 r.";

// Kształt numeru wersji: cyfry rozdzielone kropkami (CHECK w tabeli `terms_acceptance`).
const VERSION_SHAPE = /^[0-9]+(\.[0-9]+){0,3}$/;

export function isTermsVersion(value: unknown): value is string {
  return typeof value === "string" && VERSION_SHAPE.test(value);
}

// Pole wyboru na ekranie akceptacji: zaznaczone pole natywnego formularza przychodzi jako
// „on” (przeglądarka) albo „true” (żądanie JSON); każda inna wartość to brak akceptacji.
export function isAcceptanceGiven(value: unknown): boolean {
  return value === "on" || value === "true" || value === true;
}
