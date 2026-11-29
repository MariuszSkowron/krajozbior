import type { Metadata } from "next";
import Link from "next/link";

import styles from "./not-found.module.css";

export const metadata: Metadata = { title: "Nie znaleziono — Krajozbiór" };

// One "not found" for every missing or hidden resource: it never says whether
// something private exists at the address.
export default function NotFound() {
  return (
    <div className="content-width">
      <h1>Nie znaleziono</h1>
      <p>Tej strony nie ma albo nie jest dostępna.</p>
      <div className={styles.actions}>
        <Link className="button button--outline" href="/">
          Wróć na stronę główną
        </Link>
        <Link className="button button--outline" href="/search">
          Zobacz kolekcje
        </Link>
      </div>
    </div>
  );
}
