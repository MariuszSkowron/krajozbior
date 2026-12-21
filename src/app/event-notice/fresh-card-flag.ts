import { createPageFlag } from "@/app/page-flag";

// „Ta wizyta dała kartę”: ustawia ją potwierdzenie wizyty, zanim odświeży stronę miejsca (K5-01).
// Odświeżona strona czyta posiadanie, więc pasek wydarzenia od razu mówiłby „Masz już kartę…”
// obok komunikatu „Masz nową kartę… Odsłoń w skrytce”: dwie drogi do tej samej karty. Zdanie
// posiadacza w pasku zapamiętuje flagę z chwili swojego zamontowania (`HeldLine`) i do ponownego
// wczytania strony się nie pokazuje. Na stronie kolekcji flaga jest zawsze wyłączona.
export const freshCardFlag = createPageFlag();
