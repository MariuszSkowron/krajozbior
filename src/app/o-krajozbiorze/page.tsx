import type { Metadata } from "next";

import { CONTACT_EMAIL } from "@/features/legal/domain/legal-pages";
import { JsonLdScript } from "@/lib/seo/json-ld-script";
import { pageOpenGraph } from "@/lib/seo/page-metadata";
import { aboutJsonLd } from "@/lib/seo/structured-data";
import { siteUrl } from "@/lib/site-url";

import styles from "./o-krajozbiorze.module.css";

// Strona „O Krajozbiorze”: publiczna, bez logowania. Czym jest serwis, skąd biorą się kolekcje
// i kto za nim stoi. Brzmienie tekstu jest zaakceptowane przez właściciela; nie zmieniaj go bez
// jego zgody.
const TITLE = "O Krajozbiorze — Krajozbiór";
const DESCRIPTION =
  "Krajozbiór to album miejsc w Polsce: tych, które warto zobaczyć, i tych, które masz już za sobą.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/o-krajozbiorze" },
  ...pageOpenGraph({ title: TITLE, description: DESCRIPTION, path: "/o-krajozbiorze" }),
};

export default function AboutPage() {
  return (
    <article className={`content-width ${styles.page}`}>
      <JsonLdScript data={aboutJsonLd(siteUrl(), DESCRIPTION)} />
      <div className={styles.section}>
        <h1>O Krajozbiorze</h1>
        <p>
          {DESCRIPTION} Wybierasz gotową kolekcję, na przykład zamki, cerkwie czy wieże ciśnień.
          Jedziesz, potwierdzasz wizytę na miejscu, a kolekcja się zapełnia.
        </p>
      </div>

      <section aria-labelledby="kolekcje" className={styles.section}>
        <h2 id="kolekcje">Skąd się biorą kolekcje</h2>
        <p>
          Kolekcje przygotowuje redakcja serwisu. Dane o miejscach pochodzą z Wikidanych, rejestru
          zabytków Narodowego Instytutu Dziedzictwa, Wikipedii i OpenStreetMap, a zdjęcia z
          Wikimedia Commons. Przy każdym miejscu podajemy źródło i licencję. Przy opisach pomaga
          sztuczna inteligencja. Redakcja je sprawdza i poprawia, także po Twoich zgłoszeniach.
        </p>
      </section>

      <section aria-labelledby="autor" className={`${styles.section} ${styles.author}`}>
        <h2 id="autor">Kto za tym stoi</h2>
        {/* eslint-disable-next-line @next/next/no-img-element -- mały plik z `public/`, bez optymalizatora */}
        <img
          className={styles.photo}
          src="/mariusz-skowron.webp"
          width={360}
          height={371}
          alt="Mariusz Skowron"
          loading="lazy"
        />
        <p>
          Nazywam się Mariusz Skowron. Od zawsze ciągnie mnie w drogę: do zamków, wież i miejsc, o
          których mało kto słyszał. Krajozbiór zbudowałem, żeby takie miejsca łatwiej było znaleźć i
          żeby po podróży zostało coś więcej niż zdjęcia w telefonie.
        </p>
        <p>
          Nie jestem programistą. Na co dzień projektuję agentów AI i tak powstał Krajozbiór: kod
          piszą agenci, a ja decyduję, co i jak ma działać. Projekt dostał wyróżnienie „Best
          Project” na kursie AI Tech Leaders.
        </p>
        <p>
          <span className={styles.contact}>
            Napisz: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
          </span>
          <span className={styles.separator}> · </span>
          <span className={styles.contact}>
            Więcej o mnie:{" "}
            <a href="https://mariuszskowron.pl" rel="noopener noreferrer">
              mariuszskowron.pl
            </a>
          </span>
        </p>
      </section>
    </article>
  );
}
