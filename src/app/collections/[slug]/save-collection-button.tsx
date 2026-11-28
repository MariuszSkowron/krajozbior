"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import styles from "@/app/my/collections/collections.module.css";
import { changeSavedCollection } from "@/app/saved-collection-request";
import { useHydrated } from "@/app/use-hydrated";

type Props = { collectionId: string; initialSaved: boolean };

// Saves or unsaves the collection through the album route (PUT / DELETE, same
// origin). The page is rendered on the server for the signed-in explorer; this
// button only changes the save and asks the server to render the page again.
// After a save the state "✓ Zapisana" replaces the big button, the removal is a small button
// beside it, and the confirmation stands above them (visible without scrolling on a phone).
export function SaveCollectionButton({ collectionId, initialSaved }: Props) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [saved, setSaved] = useState(initialSaved);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);

  async function toggle() {
    setPending(true);
    setError(null);

    const change = await changeSavedCollection(collectionId, saved ? "DELETE" : "PUT");

    if (change.ok) {
      setSaved(!saved);
      setRemoved(saved);
      router.refresh();
    } else {
      setError(change.message);
    }

    setPending(false);
  }

  const spinner = pending ? <span className={styles.spinner} aria-hidden="true" /> : null;

  return (
    <div className={styles.saveAction}>
      <div className={styles.saveStatus} role="status">
        {pending ? (
          "Zapisuję…"
        ) : error !== null ? (
          <p className={styles.saveError}>
            <span className={styles.saveErrorPrefix}>Błąd:</span> {error}
          </p>
        ) : saved ? (
          <p className={styles.saveSuccess}>
            Kolekcja jest w „Moich kolekcjach”.{" "}
            <a href="#miejsca">Wybierz pierwsze miejsce z listy.</a>
          </p>
        ) : removed ? (
          "Usunięto z zapisanych."
        ) : null}
      </div>
      <div className={styles.saveRow}>
        {saved ? (
          <>
            <span className={styles.savedState}>
              <span aria-hidden="true">✓</span> Zapisana
            </span>
            <button
              type="button"
              className={`button button--quiet ${styles.removeSaved}`}
              disabled={pending || !hydrated}
              aria-busy={pending}
              onClick={() => void toggle()}
            >
              Usuń z zapisanych
              {spinner}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="button button--primary"
            disabled={pending || !hydrated}
            aria-busy={pending}
            onClick={() => void toggle()}
          >
            Zapisuję kolekcję
            {spinner}
          </button>
        )}
      </div>
    </div>
  );
}
