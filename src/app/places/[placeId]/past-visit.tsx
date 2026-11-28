"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { PastVisitDateFields } from "@/app/past-visit-date-fields";
import { PastVisitMessage } from "@/app/past-visit-message";
import styles from "@/app/past-visit.module.css";
import { useHydrated } from "@/app/use-hydrated";
import { VisitMark } from "@/design-system/components/visit-mark";

import { revealResult } from "./reveal-result";
import {
  EMPTY_PAST_VISIT_DATE,
  INCOMPLETE_DATE_MESSAGE,
  pastVisitFailureMessage,
  pastVisitRemovalFailureMessage,
  pastVisitPlaceSavedMessage,
  toPastVisitDateBody,
  type PastVisitDateForm,
} from "@/features/visits/domain/past-visit-form";

// `existing` is the text of the explorer's visit from the past ("Z przeszłości ·
// marzec 2019"), or null when there is none.
// `showMark` is false when the mark stands above the photo (one mark per place).
// `onSaved` tells the page that a visit from the past was saved (it then shows "Co dalej").
type Props = {
  placeId: string;
  existing: string | null;
  showMark?: boolean;
  onSaved?: () => void;
  /** Tells the page the form is open (then "Potwierdzam wizytę" is not a second main button). */
  onOpenChange?: (open: boolean) => void;
};

// "Zaznaczam wcześniejszą wizytę" (E2-S6): the secondary action of the place page, in the
// content, never in the pinned bar (spec decision P5). One visit from the past
// per place: while there is one, the box shows it with the button that takes it
// back (only a visit from the past; a visit confirmed on site is never touched).
// The page is rendered again after a change (`router.refresh()`); the message
// stays in this component and gets the focus, because the button that had it
// disappears.
export function PastVisit({ placeId, existing, showMark = true, onSaved, onOpenChange }: Props) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [open, setOpenState] = useState(false);

  function setOpen(next: boolean) {
    setOpenState(next);
    onOpenChange?.(next);
  }

  const [form, setForm] = useState<PastVisitDateForm>(EMPTY_PAST_VISIT_DATE);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);

  // The opened form comes into view whole (its "Zapisz wizytę…" button above the pinned bar); the
  // first choice already has the focus (`focusFirst`).
  useEffect(() => {
    if (open) {
      revealResult(formRef.current, formRef.current);
    }
  }, [open]);

  // The answer of a save or a removal comes into view once its text is in the page (above the
  // pinned bar), not only gets the focus.
  useEffect(() => {
    if (message !== "") {
      revealResult((failed ? alertRef : statusRef).current);
    }
  }, [message, failed]);

  function finish(text: string, isFailure: boolean) {
    setMessage(text);
    setFailed(isFailure);
    setPending(false);
    // Both regions are in the page all the time, so the focus does not have to wait
    // for the render that puts the text in (it comes after this microtask).
    queueMicrotask(() =>
      (isFailure ? alertRef : statusRef).current?.focus({ preventScroll: true }),
    );
  }

  async function save() {
    const date = toPastVisitDateBody(form);

    if (date === null) {
      finish(INCOMPLETE_DATE_MESSAGE, true);

      return;
    }

    setPending(true);
    setMessage("");

    try {
      const response = await fetch("/api/me/visits/past", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ placeIds: [placeId], date }),
      });

      if (response.status === 201) {
        const answer = (await response.json()) as { recorded: number; alreadyVisited: number };

        setOpen(false);
        finish(pastVisitPlaceSavedMessage(answer.recorded, answer.alreadyVisited), false);
        onSaved?.();
        router.refresh();
      } else {
        finish(pastVisitFailureMessage(response.status, false), true);
      }
    } catch {
      finish("Brak połączenia. Spróbuj ponownie.", true);
    }
  }

  async function remove() {
    setPending(true);
    setMessage("");

    try {
      const response = await fetch(`/api/me/visits/past/${placeId}`, { method: "DELETE" });

      if (response.status === 204) {
        finish("Usunięto wizytę z przeszłości.", false);
        router.refresh();
      } else {
        finish(pastVisitRemovalFailureMessage(response.status), true);
      }
    } catch {
      finish("Brak połączenia. Spróbuj ponownie.", true);
    }
  }

  return (
    <div className={styles.secondary}>
      {existing === null ? (
        <>
          <button
            ref={openerRef}
            type="button"
            className="button button--outline"
            aria-expanded={open}
            aria-controls={open ? "wizyta-z-przeszlosci" : undefined}
            disabled={pending || !hydrated}
            onClick={() => setOpen(!open)}
          >
            Zaznaczam wcześniejszą wizytę
          </button>
          {open ? (
            <form
              ref={formRef}
              id="wizyta-z-przeszlosci"
              className={styles.form}
              // The form checks the chosen field itself; native checks (`min`, `max`) would
              // also stop the submit because of a hidden field, with no message.
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <PastVisitDateFields
                legend="Kiedy to było?"
                value={form}
                onChange={setForm}
                focusFirst
              />
              <div className={styles.actions}>
                <button
                  type="submit"
                  className="button button--primary"
                  disabled={pending}
                  aria-busy={pending}
                >
                  Zapisz wizytę z przeszłości
                </button>
                <button
                  type="button"
                  className="button button--outline"
                  disabled={pending}
                  onClick={() => {
                    setForm(EMPTY_PAST_VISIT_DATE);
                    setOpen(false);
                    // The form disappears, so the focus goes back to the button that opened it.
                    openerRef.current?.focus();
                  }}
                >
                  Anuluj
                </button>
              </div>
            </form>
          ) : null}
        </>
      ) : (
        <>
          {showMark ? (
            <p className={styles.visitMark}>
              <VisitMark>{existing}</VisitMark>
            </p>
          ) : null}
          <button
            type="button"
            className="button button--outline"
            disabled={pending || !hydrated}
            aria-busy={pending}
            onClick={() => void remove()}
          >
            Usuń wizytę z przeszłości
          </button>
        </>
      )}
      <PastVisitMessage
        message={message}
        failed={failed}
        statusRef={statusRef}
        alertRef={alertRef}
      />
    </div>
  );
}
