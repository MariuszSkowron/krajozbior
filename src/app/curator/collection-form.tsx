"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

import {
  COLLECTION_SUMMARY_MAX_LENGTH,
  COLLECTION_TITLE_MAX_LENGTH,
  REGIONS,
  REGION_LABELS,
  type Region,
} from "@/features/catalog/domain/collection";

import { differingFields, type CollectionField, type CollectionValues } from "./collection-draft";
import { callApi } from "./curator-api";
import { failed, Field, FeedbackRegion, type Feedback } from "./curator-ui";
import styles from "./curator.module.css";
import { fieldHints } from "./failure-message";
import {
  DETAILS_HEADING_ID,
  FIRST_FIELD_ID,
  FORM_ID,
  LoadSavedDialog,
  SAVE_BUTTON_ID,
  useUnsavedChanges,
} from "./unsaved-changes";
import { useCollectionDraft } from "./use-collection-draft";

type CollectionFormProps = Readonly<
  | { mode: "create"; organizationId: string }
  | {
      mode: "edit";
      collection: { title: string; summary: string; region: Region } & {
        id: string;
        version: number;
        status: "draft" | "published";
      };
    }
>;

const FIELDS = {
  title: ["collection-title", "Nazwa"],
  summary: ["collection-summary", "Opis"],
  region: ["collection-region", "Województwo"],
} as const;

const NO_CHANGES_ID = "collection-no-changes";

const LOADED_MESSAGE = "Wczytano zapisaną wersję kolekcji.";

const EMPTY: CollectionValues = { title: "", summary: "", region: "pomorskie" };

// Name, short description and voivodeship of a collection. The fields keep
// their text in one draft (use-collection-draft.ts): a new version of the
// collection (publication, a save, a reload) does not start them over.
export function CollectionForm(props: CollectionFormProps) {
  const router = useRouter();
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [pending, setPending] = useState(false);
  const [confirmingLoad, setConfirmingLoad] = useState(false);
  const { setDirty, setKnownVersion, setPending: shareHold, registerActions } = useUnsavedChanges();
  const formRef = useRef<HTMLFormElement>(null);
  // Mirrors `pending` for the actions handed to the rest of the screen.
  const running = useRef(false);
  // Who waits for the result of the save (the "Zapisz i wyjdź" of the guard).
  const waiting = useRef<((saved: boolean) => void) | null>(null);
  const saved: CollectionValues =
    props.mode === "edit"
      ? {
          title: props.collection.title,
          summary: props.collection.summary,
          region: props.collection.region,
        }
      : EMPTY;
  const version = props.mode === "edit" ? props.collection.version : null;
  const {
    state,
    dirty,
    edit,
    saved: markSaved,
    resolveConflict,
    discard,
  } = useCollectionDraft(saved, version);
  const { draft } = state;

  useEffect(() => setDirty(dirty), [dirty, setDirty]);
  useEffect(() => () => setDirty(false), [setDirty]);
  useEffect(() => shareHold(pending), [pending, shareHold]);
  // The newest version the server told the form about (a save answers with it before
  // the page is refreshed): publication sends it instead of the page's older one.
  useEffect(() => setKnownVersion(state.serverVersion), [state.serverVersion, setKnownVersion]);
  useEffect(() => () => setKnownVersion(null), [setKnownVersion]);
  useEffect(() => {
    registerActions({
      save: () =>
        // A save is already running: no second one, and no one left waiting for an answer.
        running.current
          ? Promise.resolve(false)
          : new Promise<boolean>((resolve) => {
              waiting.current = resolve;
              formRef.current?.requestSubmit();
            }),
      discard,
    });

    return () => registerActions(null);
  }, [registerActions, discard]);

  // The answer to whoever waits for the save.
  function settle(saved: boolean) {
    waiting.current?.(saved);
    waiting.current = null;
  }

  // Nothing to save: the button says so (an existing collection only; a new one
  // may be created from the defaults).
  const unchanged = props.mode === "edit" && !dirty;
  // A field that someone else changed in the meantime and that differs from the typed
  // text shows the saved value under it (text, not only colour).
  const savedByOthers = differingFields(state.serverValues, state.baseline);
  const unlike = differingFields(state.serverValues, draft);
  const savedBy = (name: CollectionField) =>
    savedByOthers.includes(name) && unlike.includes(name)
      ? name === "region"
        ? (REGION_LABELS[state.serverValues.region as Region] ?? state.serverValues.region)
        : state.serverValues[name]
      : undefined;
  const refused = feedback?.kind === "error" ? feedback.fields : [];
  const hint = (name: keyof typeof FIELDS) =>
    refused.includes(name) ? fieldHints[name] : undefined;

  // After a conflict: take what the server has now instead of the typed text.
  function loadSaved(message: string) {
    setFeedback({ kind: "info", message });
    resolveConflict("load", () => router.refresh());
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pending) {
      settle(false);

      return;
    }

    const sent = draft;

    running.current = true;
    setPending(true);

    if (props.mode === "create") {
      const result = await callApi<{ id: string }>(
        "POST",
        "/api/curator/collections",
        "collection",
        { organizationId: props.organizationId, ...sent },
      );

      if (result.ok) {
        // Someone waits for the save ("Zapisz i wyjdź"): they go to their own address.
        const awaited = waiting.current !== null;

        settle(true);

        if (!awaited) {
          router.push(`/curator/collections/${result.value.id}`);
        }

        return;
      }

      setFeedback(failed(result.failure));
      running.current = false;
      setPending(false);
      settle(false);

      return;
    }

    // The version of the collection the curator started from, not the newest one
    // the page knows: a save over someone else's change ends in a conflict.
    const baselineVersion = state.baselineVersion ?? props.collection.version;
    const result = await callApi<{ version?: number } | null>(
      "PATCH",
      `/api/curator/collections/${props.collection.id}`,
      "collection",
      { version: baselineVersion, ...sent },
    );

    running.current = false;
    setPending(false);

    if (result.ok) {
      const next = result.value?.version;

      markSaved(sent, typeof next === "number" ? next : baselineVersion + 1);
      setFeedback({
        kind: "success",
        message:
          props.collection.status === "published"
            ? "Zapisano. Zmiany już widzą odkrywcy."
            : "Zapisano. To szkic, odkrywcy go jeszcze nie widzą.",
      });
      router.refresh();
      // The button of the bar that had the focus is gone: the focus goes to the
      // heading of the section instead of falling to the page.
      document.getElementById(DETAILS_HEADING_ID)?.focus();
      settle(true);
    } else {
      setFeedback(failed(result.failure));
      settle(false);
    }
  }

  return (
    <div>
      <FeedbackRegion
        feedback={feedback}
        fields={FIELDS}
        onReload={() =>
          dirty ? setConfirmingLoad(true) : loadSaved("Wczytano aktualną wersję kolekcji.")
        }
        staleExtra={
          props.mode === "edit" ? (
            <>
              <p>Twoje zmiany są nadal w formularzu.</p>
              <div className={styles.actions}>
                <button
                  type="button"
                  className="button button--outline"
                  onClick={() => (dirty ? setConfirmingLoad(true) : loadSaved(LOADED_MESSAGE))}
                >
                  Wczytaj zapisaną wersję
                </button>
                <button
                  type="button"
                  className="button button--outline"
                  onClick={() => {
                    setFeedback(null);
                    resolveConflict("keep", () => router.refresh());
                    document.getElementById(FIRST_FIELD_ID)?.focus();
                  }}
                >
                  Zostań przy moich zmianach
                </button>
              </div>
            </>
          ) : undefined
        }
      />
      <LoadSavedDialog
        open={confirmingLoad}
        onClose={() => setConfirmingLoad(false)}
        onConfirm={() => loadSaved(LOADED_MESSAGE)}
      />
      <form id={FORM_ID} ref={formRef} className={styles.form} onSubmit={submit} noValidate>
        <Field
          id={FIELDS.title[0]}
          label="Nazwa"
          help={`Do ${COLLECTION_TITLE_MAX_LENGTH} znaków.`}
          invalidHint={hint("title")}
          savedVersion={savedBy("title")}
        >
          {(aria) => (
            <input
              {...aria}
              name="title"
              type="text"
              maxLength={COLLECTION_TITLE_MAX_LENGTH}
              value={draft.title}
              onChange={(event) => edit("title", event.currentTarget.value)}
              required
              autoComplete="off"
            />
          )}
        </Field>
        <Field
          id={FIELDS.summary[0]}
          label="Krótki opis"
          help={`${draft.summary.replace(/\r\n?/g, "\n").length} / ${COLLECTION_SUMMARY_MAX_LENGTH} znaków`}
          invalidHint={hint("summary")}
          savedVersion={savedBy("summary")}
        >
          {(aria) => (
            <textarea
              {...aria}
              name="summary"
              rows={4}
              value={draft.summary}
              onChange={(event) => edit("summary", event.currentTarget.value)}
            />
          )}
        </Field>
        <Field
          id={FIELDS.region[0]}
          label="Województwo"
          invalidHint={hint("region")}
          savedVersion={savedBy("region")}
        >
          {(aria) => (
            <select
              {...aria}
              name="region"
              value={draft.region}
              onChange={(event) => edit("region", event.currentTarget.value)}
              required
            >
              {REGIONS.map((region) => (
                <option key={region} value={region}>
                  {REGION_LABELS[region]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className={styles.actions}>
          <button
            id={props.mode === "edit" ? SAVE_BUTTON_ID : undefined}
            type="submit"
            className={`button button--primary ${styles.pending}`}
            aria-disabled={pending || unchanged}
            aria-describedby={unchanged ? NO_CHANGES_ID : undefined}
            onClick={(event) => {
              if (pending || unchanged) {
                event.preventDefault();
              }
            }}
          >
            {props.mode === "create"
              ? pending
                ? "Tworzenie…"
                : "Utwórz szkic kolekcji"
              : pending
                ? "Zapisywanie…"
                : "Zapisz zmiany"}
          </button>
          {unchanged ? (
            <span id={NO_CHANGES_ID} className={styles.visuallyHidden}>
              Brak zmian do zapisania
            </span>
          ) : null}
        </div>
      </form>
    </div>
  );
}
