"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { revealResult } from "@/app/places/[placeId]/reveal-result";
import styles from "@/app/my/collections/collections.module.css";
import { changeSavedCollection } from "@/app/saved-collection-request";
import { useHydrated } from "@/app/use-hydrated";

import { consumeSaveIntent } from "./save-intent-marker";

type Props = {
  collectionId: string;
  initialSaved: boolean;
  /**
   * The address carries `?zapisz=1`: the save is made once on arrival (the same call as the click)
   * only when this tab holds the marker left by the click on "Tak, zakładam konto" or "Mam konto"
   * for this collection (see `save-intent-marker.ts`). Without the marker nothing is saved. In both
   * cases `cleanPath` replaces the address, so a reload does not repeat it.
   */
  autoSave?: boolean;
  cleanPath?: string;
  /** Where "Wybierz miejsce." leads: the list on the same page, unless the button stands elsewhere. */
  placesHref?: string;
};

// Saves or unsaves the collection through the album route (PUT / DELETE, same
// origin). The page is rendered on the server for the signed-in explorer; this
// button only changes the save and asks the server to render the page again.
// After a save the state "✓ Zapisana" replaces the big button, the removal is a small button
// beside it, and the confirmation stands above them (visible without scrolling on a phone).
export function SaveCollectionButton({
  collectionId,
  initialSaved,
  autoSave = false,
  cleanPath,
  placesHref = "#miejsca",
}: Props) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [saved, setSaved] = useState(initialSaved);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);
  const [changes, setChanges] = useState(0);
  // Changes made by a click: only these move the focus and the view. The automatic save on
  // arrival only announces itself in the status region.
  const [clickChanges, setClickChanges] = useState(0);
  const actionRef = useRef<HTMLDivElement>(null);
  // The button on show (removal or save): the one that had the focus is gone after a change.
  const buttonRef = useRef<HTMLButtonElement>(null);

  // After a change the confirmation and the buttons come into view above the bottom bar, and the
  // focus goes to the button that took the place of the pressed one.
  useEffect(() => {
    if (clickChanges > 0) {
      revealResult(actionRef.current);
      buttonRef.current?.focus({ preventScroll: true });
    }
  }, [clickChanges]);

  async function toggle(automatic = false) {
    setPending(true);
    setError(null);

    const change = await changeSavedCollection(collectionId, saved ? "DELETE" : "PUT");

    if (change.ok) {
      setSaved(!saved);
      setRemoved(saved);
      setChanges(changes + 1);
      if (!automatic) {
        setClickChanges(clickChanges + 1);
      }
      router.refresh();
    } else {
      setError(change.message);
    }

    setPending(false);
  }

  const autoSaveStarted = useRef(false);

  useEffect(() => {
    if (!autoSave || autoSaveStarted.current) {
      return;
    }

    autoSaveStarted.current = true;

    // The marker is deleted by `consumeSaveIntent` before the request is sent.
    const confirmed = consumeSaveIntent(collectionId);
    const cleanAddress = () => {
      if (cleanPath !== undefined) {
        router.replace(cleanPath, { scroll: false });
      }
    };

    if (confirmed) {
      void (async () => {
        await toggle(true);
        cleanAddress();
      })();
    } else {
      cleanAddress();
    }
    // Once, on arrival: `toggle` closes over the state of this first render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSave]);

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
              Zapisano w „Moich kolekcjach”. <a href={placesHref}>Wybierz miejsce.</a>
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
