import type { DescriptionReference } from "@/features/catalog/domain/description-reference";

import styles from "./curator.module.css";

// Źródła opisu w formularzu miejsca (D-79, etap 1): kurator widzi listę i może usuwać pozycje.
// Nic nie znika przed „Zapisz zmiany”: „Usuń” przekreśla pozycję i zmienia się w „Przywróć”.
// Przycisk zostaje ten sam, więc fokus na nim zostaje, a stan czyta też czytnik ekranu.
export function DescriptionReferencesField({
  id,
  references,
  removed,
  onToggle,
  descriptionChanged,
  descriptionEmpty = false,
}: Readonly<{
  id: string;
  references: readonly DescriptionReference[];
  /** Positions (0-based) of the entries to remove on save. */
  removed: ReadonlySet<number>;
  onToggle: (position: number) => void;
  descriptionChanged: boolean;
  /** Nothing but white space in "Opis": saving it clears the list. */
  descriptionEmpty?: boolean;
}>) {
  const notice = descriptionEmpty
    ? "Bez opisu źródła też znikną po zapisaniu."
    : descriptionChanged
      ? "Sprawdź, czy źródła nadal pasują do opisu."
      : null;

  return (
    <div className={styles.references}>
      <p role="status" className={notice === null ? styles.referencesCheck : styles.notice}>
        {notice}
      </p>
      <section id={id} tabIndex={-1} aria-labelledby={`${id}-title`}>
        <h2 id={`${id}-title`} className={styles.referencesTitle}>
          Źródła opisu
        </h2>
        <p className={styles.help}>
          Odkrywca widzi je pod opisem. Usuń te, które nie pasują już do tekstu. Usuniętych źródeł
          nie przywrócisz po zapisaniu.
        </p>
        <ul className={styles.referencesList}>
          {references.map(({ text, url, lang }, position) => {
            const gone = removed.has(position);

            return (
              <li key={position}>
                <span className={gone ? styles.referenceRemoved : undefined}>
                  {url === undefined ? (
                    <span lang={lang}>{text}</span>
                  ) : (
                    <>
                      <a
                        href={url}
                        lang={lang}
                        hrefLang={lang}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {text}
                      </a>
                      <span className={styles.visuallyHidden}> (otworzy się w nowej karcie)</span>
                    </>
                  )}
                </span>
                {gone ? <span className={styles.visuallyHidden}> (do usunięcia)</span> : null}
                <button
                  type="button"
                  className="button button--outline"
                  aria-label={`${gone ? "Przywróć" : "Usuń"} źródło: ${text}`}
                  onClick={() => onToggle(position)}
                >
                  {gone ? "Przywróć" : "Usuń"}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
