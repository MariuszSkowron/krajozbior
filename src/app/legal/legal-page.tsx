import type { Metadata } from "next";
import Link from "next/link";

import { LEGAL_DOCUMENTS, PREVIOUS_LEGAL_DOCUMENTS } from "@/features/legal/content";
import { legalPage, type LegalSlug } from "@/features/legal/domain/legal-pages";
import { parseMarkdown, type Block } from "@/features/legal/domain/markdown";

import { DocumentToc } from "./document-toc";
import { LegalBlocks } from "./legal-document";
import styles from "./legal.module.css";

type HeadingBlock = Extract<Block, { kind: "heading" }>;

// Tytuł karty stron prawnych. Od wersji 1.1 (pierwszej obowiązującej) strony są indeksowane;
// `noindex` obowiązywał tylko dla wersji roboczej (E11-Q15 A). Poprzednia wersja dokumentu
// (np. `/regulamin/1.1`) jest dostępna z adresu, ale nie trafia do wyszukiwarek.
export function legalMetadata(slug: LegalSlug, previous = false): Metadata {
  if (previous) {
    const { version } = PREVIOUS_LEGAL_DOCUMENTS[slug]!;

    return {
      title: `${legalPage(slug).title}, wersja ${version} — Krajozbiór`,
      robots: { index: false },
    };
  }

  return {
    title: `${legalPage(slug).title} — Krajozbiór`,
    alternates: { canonical: legalPage(slug).path },
  };
}

// Strona prawna (F-K3, spec E11, sekcja 5.9): publiczna, bez logowania. U góry numer wersji
// z datą wejścia w życie, spis treści z kotwicami (dla długich tekstów) i lista wersji
// dokumentu (regulamin rozdz. 16 ust. 1, polityka pkt 15). Z `previous` pokazuje poprzednią
// wersję dokumentu, jeśli ją mamy (regulamin i polityka prywatności).
export function LegalPage({
  slug,
  previous = false,
}: Readonly<{ slug: LegalSlug; previous?: boolean }>) {
  const currentDocument = LEGAL_DOCUMENTS[slug];
  const previousDocument = PREVIOUS_LEGAL_DOCUMENTS[slug];
  const document = previous ? previousDocument! : currentDocument;
  const { title, path } = legalPage(slug);
  const blocks = parseMarkdown(document.markdown);
  const sections = blocks.filter(
    (block): block is HeadingBlock => block.kind === "heading" && block.level === 2,
  );

  return (
    <article
      className={`content-width ${styles.page}${sections.length >= 4 ? ` ${styles.withToc}` : ""}`}
    >
      <div className={styles.head}>
        <h1>{title}</h1>
        <p className={styles.version}>
          {previous ? (
            <>
              Wersja {document.version} — obowiązywała od {document.date} do wejścia w życie wersji{" "}
              {currentDocument.version} ({currentDocument.date}). To nie jest bieżący tekst.{" "}
              <Link href={path}>Przejdź do wersji {currentDocument.version}</Link>.
            </>
          ) : (
            <>
              Wersja {document.version} — obowiązuje od {document.date}
              {previousDocument === undefined ? null : (
                <>
                  {" "}
                  · <a href="#wersje-dokumentu">Poprzednie wersje</a>
                </>
              )}
            </>
          )}
        </p>
      </div>
      {sections.length >= 4 ? (
        <DocumentToc items={sections.map(({ id, text }) => ({ id, text }))} />
      ) : null}
      <div className={styles.text}>
        <div className={styles.body}>
          <LegalBlocks blocks={blocks} />
        </div>
        <section aria-labelledby="wersje-dokumentu" className={styles.versions}>
          <h2 id="wersje-dokumentu">Wersje tego dokumentu</h2>
          <ul>
            <li>
              {previous ? (
                <Link href={path}>
                  Wersja {currentDocument.version} z dnia {currentDocument.date}
                </Link>
              ) : (
                <>
                  Wersja {currentDocument.version} z dnia {currentDocument.date}
                </>
              )}{" "}
              (obowiązująca)
            </li>
            {previousDocument === undefined ? null : (
              <li>
                {previous ? (
                  <>
                    Wersja {previousDocument.version} z dnia {previousDocument.date} (ta strona)
                  </>
                ) : (
                  <>
                    <Link href={`${path}/${previousDocument.version}`}>
                      Wersja {previousDocument.version} z dnia {previousDocument.date}
                    </Link>{" "}
                    (poprzednia)
                  </>
                )}
              </li>
            )}
          </ul>
        </section>
      </div>
    </article>
  );
}
