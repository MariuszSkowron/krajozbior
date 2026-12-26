import {
  REFERENCE_LANG_NOTES,
  descriptionParagraphs,
  type DescriptionReference,
} from "@/features/catalog/domain/description-reference";
import { hyphenatePolish } from "@/features/catalog/infrastructure/hyphenate";

import { CleanCopy } from "./clean-copy";
import styles from "./place-description.module.css";
import { ReadMore } from "./read-more";

// Opis miejsca (D-79): akapity (pusty wiersz zaczyna nowy), wyjustowane, z miękkimi łącznikami
// dodanymi tylko tu, przy wyświetlaniu (kopiowanie je usuwa: `CleanCopy`). Od drugiego akapitu
// tekst chowa się pod „Czytaj dalej”, razem ze źródłami. Bez źródeł nie ma po nich śladu.
export function PlaceDescription({
  description,
  references,
}: Readonly<{ description: string; references: readonly DescriptionReference[] }>) {
  const [first = "", ...rest] = descriptionParagraphs(description);
  const sources = <DescriptionSources references={references} />;

  return (
    <div className={styles.description}>
      <CleanCopy />
      <p>{hyphenatePolish(first)}</p>
      {rest.length === 0 ? (
        sources
      ) : (
        <ReadMore className={styles.more}>
          {rest.map((paragraph, index) => (
            <p key={index} tabIndex={index === 0 ? -1 : undefined}>
              {hyphenatePolish(paragraph)}
            </p>
          ))}
          {sources}
        </ReadMore>
      )}
    </div>
  );
}

function DescriptionSources({
  references,
}: Readonly<{ references: readonly DescriptionReference[] }>) {
  if (references.length === 0) {
    return null;
  }

  return (
    <details className={styles.sources}>
      <summary>Źródła opisu ({references.length})</summary>
      <ul>
        {references.map(({ text, url, lang }, index) => (
          <li key={index}>
            {url === undefined ? (
              <span lang={lang}>{text}</span>
            ) : (
              <a href={url} lang={lang} hrefLang={lang} rel="noopener noreferrer">
                {text}
              </a>
            )}
            {lang === undefined ? null : ` (${REFERENCE_LANG_NOTES[lang]})`}
          </li>
        ))}
      </ul>
    </details>
  );
}
