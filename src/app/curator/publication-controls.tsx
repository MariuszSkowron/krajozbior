"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { callApi } from "./curator-api";
import { failed, FeedbackRegion, type Feedback } from "./curator-ui";
import styles from "./curator.module.css";
import { LoadSavedDialog, UNSAVED_FIRST_MESSAGE, useUnsavedChanges } from "./unsaved-changes";
import { BAR_SAVE_BUTTON_ID } from "./unsaved-ids";

type PublicationControlsProps = Readonly<{
  collection: Readonly<{
    id: string;
    title: string;
    version: number;
    status: "draft" | "published";
    /** True when the collection was ever published: it can then never be deleted (D-15). */
    wasPublished: boolean;
  }>;
}>;

// Publish, withdraw and delete (only a draft never published). Withdrawing
// keeps the saves and visits of explorers; they come back on the next
// publication. The rules are the server's: this only sends the request and
// tells the answer.
export function PublicationControls({ collection }: PublicationControlsProps) {
  const router = useRouter();
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [pending, setPending] = useState(false);
  // Clicks on an action while the form has unsaved text. The "save first" notice
  // lasts only as long as the text is unsaved, so it is derived, not stored.
  const [unsavedClicks, setUnsavedClicks] = useState(0);
  const [confirmingLoad, setConfirmingLoad] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { dirty, knownVersion } = useUnsavedChanges();
  const shown: Feedback | null =
    unsavedClicks > 0
      ? dirty
        ? { kind: "info", message: UNSAVED_FIRST_MESSAGE }
        : null
      : feedback;
  const canDelete = collection.status === "draft" && !collection.wasPublished;

  // Publishing, withdrawing and deleting do not touch the typed text, but they would
  // act on the saved version while the curator may think they act on the typed one.
  // So they ask to save or discard first, and the focus goes to the bar.
  function blockedByUnsaved(): boolean {
    if (!dirty) {
      return false;
    }

    setUnsavedClicks(unsavedClicks + 1);
    document.getElementById(BAR_SAVE_BUTTON_ID)?.focus();

    return true;
  }

  function reload() {
    setUnsavedClicks(0);
    setFeedback({ kind: "info", message: "Wczytano aktualny stan kolekcji." });
    router.refresh();
  }

  async function change(path: "publish" | "unpublish", doneMessage: string) {
    if (pending || blockedByUnsaved()) {
      return;
    }

    setUnsavedClicks(0);
    setPending(true);

    const result = await callApi(
      "POST",
      `/api/curator/collections/${collection.id}/${path}`,
      "collection",
      // A save answers with the new version before the page is refreshed; sending the page's
      // own, older one would end in a conflict nobody caused.
      { version: Math.max(collection.version, knownVersion ?? 0) },
    );

    setPending(false);

    if (result.ok) {
      setFeedback({ kind: "success", message: doneMessage });
      router.refresh();
    } else {
      setFeedback(failed(result.failure));
    }
  }

  async function remove() {
    if (pending) {
      return;
    }

    setPending(true);

    const result = await callApi(
      "DELETE",
      `/api/curator/collections/${collection.id}`,
      "collection",
    );

    if (result.ok) {
      router.push("/curator");

      return;
    }

    dialogRef.current?.close();
    setPending(false);
    setFeedback(failed(result.failure));
  }

  return (
    <section aria-labelledby="publication-heading" className={styles.section}>
      <h2 id="publication-heading">Publikacja</h2>
      {collection.status === "draft" ? (
        <p>
          Szkic widzisz tylko Ty i zespół organizacji. Po publikacji kolekcję zobaczą wszyscy.
          Publikacja wymaga co najmniej jednego miejsca.
        </p>
      ) : (
        <p>
          Kolekcja jest opublikowana. Po wycofaniu publikacji znika z katalogu, ale zapisy i wizyty
          odkrywców zostają i wracają po ponownej publikacji.
        </p>
      )}
      <FeedbackRegion
        feedback={shown}
        announceKey={unsavedClicks}
        onReload={() => (dirty ? setConfirmingLoad(true) : reload())}
      />
      <LoadSavedDialog
        open={confirmingLoad}
        onClose={() => setConfirmingLoad(false)}
        onConfirm={reload}
      />
      <div className={styles.actions}>
        {collection.status === "draft" ? (
          <button
            type="button"
            className={`button button--primary ${styles.pending}`}
            aria-disabled={pending}
            onClick={() => change("publish", "Kolekcja jest opublikowana.")}
          >
            Publikuj
          </button>
        ) : (
          <button
            type="button"
            className={`button button--outline ${styles.pending}`}
            aria-disabled={pending}
            onClick={() => change("unpublish", "Publikacja wycofana. Kolekcja wróciła do szkiców.")}
          >
            Wycofaj publikację
          </button>
        )}
        {canDelete ? (
          <button
            type="button"
            className="button button--danger"
            onClick={() => {
              if (!blockedByUnsaved()) {
                dialogRef.current?.showModal();
              }
            }}
          >
            Usuń szkic
          </button>
        ) : null}
      </div>
      {canDelete ? (
        <dialog ref={dialogRef} className={styles.dialog} aria-labelledby="delete-heading">
          <h2 id="delete-heading">Usunąć ten szkic?</h2>
          <p>
            Szkic „{collection.title}” zniknie razem z listą jego miejsc. Tego nie da się cofnąć.
            Same miejsca zostają w organizacji.
          </p>
          <div className={styles.actions}>
            <button
              type="button"
              className={`button button--danger ${styles.pending}`}
              aria-disabled={pending}
              onClick={remove}
            >
              Usuń szkic
            </button>
            <button
              type="button"
              className="button button--outline"
              onClick={() => dialogRef.current?.close()}
            >
              Anuluj
            </button>
          </div>
        </dialog>
      ) : null}
    </section>
  );
}
