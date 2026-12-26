import { useId } from "react";

import {
  UNAVAILABLE_REASON_LABELS,
  closedUntil,
  formatUnavailableDay,
  type UnavailableReason,
} from "@/features/catalog/domain/place-availability";

import styles from "./place-unavailable-notice.module.css";

// Informacja o tymczasowym zamknięciu miejsca: nagłówek z datą, powód i komunikat kuratora jako
// zwykły tekst (nigdy HTML). Sekcja stoi nad wizytą, a potwierdzanie wizyty działa jak zawsze. Po
// dniu końca zamknięcia (`today` jest dniem w Polsce) i bez stanu nie renderuje nic. Znaczenie
// niesie tekst, nie kolor.
export function PlaceUnavailableNotice({
  until,
  reason,
  message,
  today,
}: Readonly<{
  until: string | null;
  reason: UnavailableReason | null;
  message: string | null;
  today: string;
}>) {
  const headingId = useId();
  const closed = closedUntil(until, today);

  if (closed === null || reason === null || message === null) {
    return null;
  }

  return (
    <section
      className={styles.notice}
      aria-labelledby={headingId}
      data-testid="place-unavailable-notice"
    >
      <h2 id={headingId}>
        Tymczasowo zamknięte do <time dateTime={closed}>{formatUnavailableDay(closed)}</time>.
      </h2>{" "}
      <p>
        {/* „Inny powód” nic nie mówi odkrywcy: przy nim stoi sam komunikat. */}
        {reason === "other" ? null : `${UNAVAILABLE_REASON_LABELS[reason]}. `}
        {message}
      </p>
    </section>
  );
}
