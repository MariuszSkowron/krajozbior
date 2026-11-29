"use client";

import { useEffect, useState } from "react";

import styles from "./document-toc.module.css";

export type TocItem = Readonly<{ id: string; text: string }>;

// Spis treści dokumentu: lista odnośników do nagłówków `h2`. Bez JavaScriptu działa jako zwykłe
// odnośniki; z JavaScriptem zaznacza bieżący rozdział (`aria-current="location"`). Na komputerze
// (od 1200 px) stoi w pustym pasie po prawej stronie kolumny tekstu i przykleja się przy przewijaniu.
export function DocumentToc({ items }: Readonly<{ items: readonly TocItem[] }>) {
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    const headings = items
      .map((item) => document.getElementById(item.id))
      .filter((element): element is HTMLElement => element !== null);

    function update() {
      // Bieżący rozdział to ostatni nagłówek, który minął górną część okna.
      const line = window.innerHeight * 0.3;
      let active: string | null = null;

      for (const heading of headings) {
        if (heading.getBoundingClientRect().top <= line) {
          active = heading.id;
        }
      }
      // Na samym dole strony ostatni rozdział jest bieżący, nawet gdy jego nagłówek nie dojechał
      // do górnej części okna (krótki ostatni rozdział).
      const atBottom =
        window.scrollY > 0 &&
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      const last = headings[headings.length - 1];

      // Na górze strony (żaden nagłówek jeszcze nie minął linii) bieżąca jest pierwsza pozycja.
      setCurrent(atBottom && last ? last.id : (active ?? headings[0]?.id ?? null));
    }

    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);

    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [items]);

  return (
    <div className={styles.rail}>
      <nav aria-label="Spis treści" className={styles.toc}>
        <h2 className={styles.title}>W tym dokumencie</h2>
        <ol>
          {items.map((item) => (
            <li key={item.id}>
              <a href={`#${item.id}`} aria-current={current === item.id ? "location" : undefined}>
                {item.text}
              </a>
            </li>
          ))}
        </ol>
      </nav>
    </div>
  );
}
