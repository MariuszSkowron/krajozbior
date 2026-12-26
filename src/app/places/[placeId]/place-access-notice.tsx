import { accessNotice } from "@/features/catalog/domain/place-access-notice";
import type { AccessRestriction } from "@/features/catalog/domain/place";

import styles from "./place-page.module.css";

// Informacja o terenie miejsca prywatnego, ogrodzonego lub w ruinie (E1-S11, R-14): wiersz listy
// danych miejsca, pod adresem (D-81). Nazwa stanu jest pogrubiona, bo znaczenie niesie słowo, nie
// kolor. Miejsce bez ograniczenia nie ma tego wiersza.
export function PlaceAccessNotice({ restriction }: Readonly<{ restriction: AccessRestriction }>) {
  const notice = accessNotice(restriction);

  if (notice === null) {
    return null;
  }

  return (
    <div className={styles.fact} data-testid="place-access-notice">
      <dt>Wejście na teren</dt>
      <dd>
        <strong>{notice.title}.</strong> {notice.text}
      </dd>
    </div>
  );
}
