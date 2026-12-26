import { CONTACT_EMAIL, LEGAL_PAGES } from "@/features/legal/domain/legal-pages";

import styles from "../app-shell.module.css";
import { ReportContentLink } from "../report-content-link";

// Stopka powłoki (F-K3, spec E11 5.9), na komputerze i na telefonie: w pierwszym wierszu odnośniki
// o serwisie i kontakt, w drugim, mniejszym pismem, dokumenty i zgłoszenie naruszenia (wybór
// właściciela 26.12.2026). Oświadczenie o zdjęciach jest osiągalne z regulaminu (załącznik nr 1).
// Odnośniki są zwykłymi kotwicami: pełne wczytanie strony rysuje powłokę od nowa, więc ekranu
// akceptacji nie da się ominąć nawigacją bez przeładowania.
const FOOTER_SLUGS = ["regulamin", "polityka-prywatnosci", "zasady"] as const;

export function SiteFooter() {
  return (
    <footer className={styles.footer}>
      <nav
        aria-label="O serwisie, kontakt i dokumenty"
        className={`content-width-wide ${styles.footerRows}`}
      >
        <ul className={`${styles.footerList} ${styles.footerAbout}`}>
          <li>
            <a className={styles.footerLink} href="/o-krajozbiorze">
              O Krajozbiorze
            </a>
          </li>
          <li>
            <a className={styles.footerLink} href="/zrodla">
              Źródła danych
            </a>
          </li>
          <li>
            <a className={styles.footerLink} href={`mailto:${CONTACT_EMAIL}`}>
              Kontakt
            </a>
          </li>
        </ul>
        <ul className={`${styles.footerList} ${styles.footerDocuments}`}>
          {LEGAL_PAGES.filter((page) =>
            (FOOTER_SLUGS as readonly string[]).includes(page.slug),
          ).map((page) => (
            <li key={page.slug}>
              <a className={styles.footerLink} href={page.path}>
                {page.title}
              </a>
            </li>
          ))}
          <li>
            <ReportContentLink className={styles.footerLink} />
          </li>
        </ul>
      </nav>
    </footer>
  );
}
