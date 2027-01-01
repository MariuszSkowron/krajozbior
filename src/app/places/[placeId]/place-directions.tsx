import {
  directionsUrl,
  isNatureReserve,
  reviewsUrl,
} from "@/features/catalog/domain/place-directions";

import styles from "./place-directions.module.css";
import pageStyles from "./place-page.module.css";

// Wiersz „Dojazd” listy danych miejsca (D-87): stoi pod adresem i pod ostrzeżeniem o terenie, więc
// ostrzeżenie czyta się przed wyruszeniem w drogę. Oba odnośniki to zwykłe adresy Map Google: nic
// nie ładuje się stamtąd przed dotknięciem, a położenie odkrywcy nie jest wysyłane (D-14).
export function PlaceDirections({
  place,
}: Readonly<{
  place: Readonly<{ name: string; address: string; latitude: number; longitude: number }>;
}>) {
  return (
    <div className={pageStyles.fact} data-testid="place-directions">
      <dt>Dojazd</dt>
      <dd className={styles.body}>
        {isNatureReserve(place.name) ? (
          <p className={styles.note}>
            W rezerwacie chodzi się tylko wyznaczonym szlakiem. Sprawdź zasady przed wyjazdem.
          </p>
        ) : null}
        <a
          className="button button--outline"
          href={directionsUrl(place)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Wyznacz trasę do: ${place.name}, otwiera Mapy Google w nowej karcie`}
        >
          Wyznacz trasę
        </a>
        <a
          className={styles.reviews}
          href={reviewsUrl(place)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Opinie i godziny w Mapach Google, otwiera się w nowej karcie"
        >
          Opinie i godziny w Mapach Google
        </a>
      </dd>
    </div>
  );
}
