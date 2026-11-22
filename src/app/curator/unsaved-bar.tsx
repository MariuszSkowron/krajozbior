"use client";

import { useEffect, useRef, useState } from "react";

import { ErrorIcon } from "@/design-system/patterns/error-icon";

import { ConfirmDialog } from "./confirm-dialog";
import styles from "./curator.module.css";
import {
  BAR_SAVE_BUTTON_ID,
  FIRST_FIELD_ID,
  FORM_ID,
  RESTORED_MESSAGE,
  UNSAVED_BADGE,
  useUnsavedChanges,
} from "./unsaved-changes";

// The bar "Masz niezapisane zmiany" at the bottom of the panel column (sticky).
// It is the last element of the column, so the keyboard reaches it after the
// whole screen; "Zapisz zmiany" under the fields is close to the text, and the
// block of publishing moves the focus here. The bar appears with the first
// change, so a screen reader hears it through a status region that is always in
// the page (and says it once, not at every key).
export function UnsavedBar() {
  const { dirty, pending, mode, discard } = useUnsavedChanges();
  const [confirming, setConfirming] = useState(false);
  const [restored, setRestored] = useState(false);
  const [wasDirty, setWasDirty] = useState(dirty);
  const barRef = useRef<HTMLDivElement>(null);

  // A new change ends the "restored" message (adjusting state while rendering).
  if (dirty !== wasDirty) {
    setWasDirty(dirty);

    if (dirty) {
      setRestored(false);
    }
  }

  // Keep the focused element out from under the bar (WCAG 2.4.11): while the bar is
  // shown, the page scrolls with a margin as high as the bar.
  useEffect(() => {
    const bar = barRef.current;

    if (!dirty || bar === null) {
      return;
    }

    const root = document.documentElement;
    const apply = () => {
      root.style.scrollPaddingBottom = `${bar.offsetHeight}px`;
    };
    const observer = new ResizeObserver(apply);

    apply();
    observer.observe(bar);

    return () => {
      observer.disconnect();
      root.style.scrollPaddingBottom = "";
    };
  }, [dirty]);

  const announcement = dirty ? UNSAVED_BADGE : restored ? RESTORED_MESSAGE : "";
  const saveLabel =
    mode === "create"
      ? pending
        ? "Tworzenie…"
        : "Utwórz szkic kolekcji"
      : pending
        ? "Zapisywanie…"
        : "Zapisz zmiany";

  return (
    <>
      <div role="status" className={styles.visuallyHidden}>
        {announcement}
      </div>
      {dirty ? (
        <div ref={barRef} className={styles.unsavedBar}>
          <div className={styles.unsavedBarInner}>
            <p className={styles.unsavedText}>
              <ErrorIcon />
              {UNSAVED_BADGE}
            </p>
            <div className={styles.actions}>
              <button
                type="button"
                className="button button--outline"
                disabled={pending}
                onClick={() => setConfirming(true)}
              >
                Odrzuć zmiany
              </button>
              <button
                id={BAR_SAVE_BUTTON_ID}
                type="submit"
                form={FORM_ID}
                className={`button button--primary ${styles.pending}`}
                aria-disabled={pending}
                onClick={(event) => {
                  if (pending) {
                    event.preventDefault();
                  }
                }}
              >
                {saveLabel}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      <ConfirmDialog
        open={confirming}
        title="Odrzucić niezapisane zmiany?"
        onClose={() => setConfirming(false)}
        actions={[
          { label: "Wróć do edycji", variant: "outline", onClick: () => undefined },
          {
            label: "Odrzuć zmiany",
            variant: "danger",
            onClick: () => {
              discard();
              setRestored(true);
              document.getElementById(FIRST_FIELD_ID)?.focus();
            },
          },
        ]}
      >
        <p>Tego nie da się cofnąć.</p>
      </ConfirmDialog>
    </>
  );
}
