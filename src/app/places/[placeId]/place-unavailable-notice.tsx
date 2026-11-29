import { useId } from "react";

import {
  UNAVAILABLE_REASON_LABELS,
  closedUntil,
  formatUnavailableDay,
  type UnavailableReason,
} from "@/features/catalog/domain/place-availability";

import styles from "./place-access-notice.module.css";

// Informacja o tymczasowym zamknięciu miejsca: nagłówek z datą, powód i komunikat kuratora jako
// zwykły tekst (nigdy HTML). Sekcja stoi nad informacją o terenie i nad wizytą, a potwierdzanie
// wizyty działa jak zawsze. Po dniu końca zamknięcia (`today` jest dniem w Polsce) i bez stanu nie
// renderuje nic. Wygląd jak informacja o terenie: znaczenie niesie tekst, nie kolor.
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
      <div className={styles.pill}>
        <h2 id={headingId} className={styles.title}>
          Tymczasowo zamknięte do <time dateTime={closed}>{formatUnavailableDay(closed)}</time>
        </h2>
      </div>
      <p>
        {/* „Inny powód” nic nie mówi odkrywcy: przy nim stoi sam komunikat. */}
        {reason === "other" ? null : <strong>{UNAVAILABLE_REASON_LABELS[reason]}. </strong>}
        {message}
      </p>
    </section>
  );
}
