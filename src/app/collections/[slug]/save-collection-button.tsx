"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { revealResult } from "@/app/places/[placeId]/reveal-result";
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
  const [changes, setChanges] = useState(0);
  const actionRef = useRef<HTMLDivElement>(null);
  // The button on show (removal or save): the one that had the focus is gone after a change.
  const buttonRef = useRef<HTMLButtonElement>(null);

  // After a change the confirmation and the buttons come into view above the bottom bar, and the
  // focus goes to the button that took the place of the pressed one.
  useEffect(() => {
    if (changes > 0) {
      revealResult(actionRef.current);
      buttonRef.current?.focus({ preventScroll: true });
    }
  }, [changes]);

  async function toggle() {
    setPending(true);
    setError(null);

    const change = await changeSavedCollection(collectionId, saved ? "DELETE" : "PUT");

    if (change.ok) {
      setSaved(!saved);
      setRemoved(saved);
      setChanges(changes + 1);
      router.refresh();
    } else {
      setError(change.message);
    }

    setPending(false);
  }

  const spinner = pending ? <span className={styles.spinner} aria-hidden="true" /> : null;

  return (
    <div ref={actionRef} className={styles.saveAction}>
      <div className={styles.saveStatus} role="status">
        {pending ? (
          "Zapisywanie…"
        ) : error !== null ? (
          <p className={styles.saveError}>
            <span className={styles.saveErrorPrefix}>Błąd:</span> {error}
          </p>
        ) : saved ? (
          // The confirmation follows a click on "Zapisuję kolekcję", not every visit to a saved collection.
          changes > 0 ? (
            <p className={styles.saveSuccess}>
              Zapisano w „Moich kolekcjach”. <a href="#miejsca">Wybierz miejsce.</a>
            </p>
          ) : null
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
              ref={buttonRef}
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
            ref={buttonRef}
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
