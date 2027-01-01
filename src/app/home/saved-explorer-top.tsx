"use client";

import { Fragment, useSyncExternalStore, type ReactNode } from "react";

import styles from "../home.module.css";

// Góra Startu odkrywcy z zapisaną kolekcją (D-90 pkt 3): na telefonie wyszukiwarka stoi pod
// „Moimi kolekcjami”, na szerszym ekranie obok powitania albo pod nim. Kolejność w DOM (a więc
// także czytania i fokusu) jest taka jak na ekranie, dlatego nie przestawia jej CSS. Formularz
// jest jeden; klucze sprawiają, że przy zmianie szerokości React go przenosi, a nie tworzy od nowa.
const PHONE = "(max-width: 47.99rem)";

function subscribe(onChange: () => void) {
  const query = window.matchMedia(PHONE);

  query.addEventListener("change", onChange);

  return () => query.removeEventListener("change", onChange);
}

const isPhone = () => window.matchMedia(PHONE).matches;

export function SavedExplorerTop({
  phoneGuess,
  greeting,
  search,
  events,
  collections,
}: Readonly<{
  /** What the server assumes before the browser measures the window (from the request). */
  phoneGuess: boolean;
  greeting: ReactNode;
  search: ReactNode;
  events: ReactNode;
  collections: ReactNode;
}>) {
  const phone = useSyncExternalStore(subscribe, isPhone, () => phoneGuess);
  const searchItem = (
    <div key="search" className={styles.topSearch}>
      {search}
    </div>
  );
  const sections = [
    <Fragment key="events">{events}</Fragment>,
    <Fragment key="collections">{collections}</Fragment>,
  ];

  return (
    <div className={styles.savedTop}>
      <section key="greeting" className={styles.greeting} aria-labelledby="start-title">
        {greeting}
      </section>
      {phone ? [...sections, searchItem] : [searchItem, ...sections]}
    </div>
  );
}
