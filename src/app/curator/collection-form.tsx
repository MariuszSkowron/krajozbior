"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import {
  COLLECTION_SUMMARY_MAX_LENGTH,
  COLLECTION_TITLE_MAX_LENGTH,
  REGIONS,
  REGION_LABELS,
  type Region,
} from "@/features/catalog/domain/collection";

import type { CollectionValues } from "./collection-draft";
import { callApi } from "./curator-api";
import { failed, Field, FeedbackRegion, type Feedback } from "./curator-ui";
import styles from "./curator.module.css";
import { fieldHints } from "./failure-message";
import {
  confirmDiscard,
  SAVE_BUTTON_ID,
  UNSAVED_BADGE,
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
      };
    }
>;

const FIELDS = {
  title: ["collection-title", "Nazwa"],
  summary: ["collection-summary", "Opis"],
  region: ["collection-region", "Województwo"],
} as const;

const EMPTY: CollectionValues = { title: "", summary: "", region: "pomorskie" };

// Name, short description and voivodeship of a collection. The fields keep
// their text in one draft (use-collection-draft.ts): a new version of the
// collection (publication, a save, a reload) does not start them over.
export function CollectionForm(props: CollectionFormProps) {
  const router = useRouter();
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [pending, setPending] = useState(false);
  const { setDirty } = useUnsavedChanges();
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
  } = useCollectionDraft(saved, version);
  const { draft } = state;

  useEffect(() => setDirty(dirty), [dirty, setDirty]);
  useEffect(() => () => setDirty(false), [setDirty]);

  const refused = feedback?.kind === "error" ? feedback.fields : [];
  const hint = (name: keyof typeof FIELDS) =>
    refused.includes(name) ? fieldHints[name] : undefined;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pending) {
      return;
    }

    const sent = draft;

    setPending(true);

    if (props.mode === "create") {
      const result = await callApi<{ id: string }>(
        "POST",
        "/api/curator/collections",
        "collection",
        { organizationId: props.organizationId, ...sent },
      );

      if (result.ok) {
        router.push(`/curator/collections/${result.value.id}`);

        return;
      }

      setFeedback(failed(result.failure));
      setPending(false);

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

    setPending(false);

    if (result.ok) {
      const next = result.value?.version;

      markSaved(sent, typeof next === "number" ? next : baselineVersion + 1);
      setFeedback({ kind: "success", message: "Zapisano zmiany." });
      router.refresh();
    } else {
      setFeedback(failed(result.failure));
    }
  }

  return (
    <div>
      <FeedbackRegion
        feedback={feedback}
        fields={FIELDS}
        onReload={() => {
          if (!confirmDiscard(dirty)) {
            return;
          }

          setFeedback({ kind: "info", message: "Wczytano aktualną wersję kolekcji." });
          resolveConflict("load", () => router.refresh());
        }}
      />
      <form className={styles.form} onSubmit={submit} noValidate>
        <Field
          id={FIELDS.title[0]}
          label="Nazwa"
          help={`Do ${COLLECTION_TITLE_MAX_LENGTH} znaków.`}
          invalidHint={hint("title")}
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
        <Field id={FIELDS.region[0]} label="Województwo" invalidHint={hint("region")}>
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
            aria-disabled={pending}
            onClick={(event) => {
              if (pending) {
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
          {props.mode === "edit" && dirty ? (
            <p role="status" className={styles.notice}>
              {UNSAVED_BADGE}
            </p>
          ) : null}
        </div>
      </form>
    </div>
  );
}
