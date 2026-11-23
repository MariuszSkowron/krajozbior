"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";

import {
  initialDraftState,
  isDirty,
  reduceDraft,
  type CollectionField,
  type CollectionValues,
} from "./collection-draft";

type Intent = "keep" | "load";

// The state of the form fields (see collection-draft.ts). The fields are not
// remounted when the page brings a new version: the new data only moves
// `serverValues` / `serverVersion` (or everything, when nothing was typed).
export function useCollectionDraft(values: CollectionValues, version: number | null) {
  const [state, dispatch] = useReducer(reduceDraft, undefined, () =>
    initialDraftState(values, version),
  );
  // What the server delivered last.
  const latest = useRef({ values, version });

  useEffect(() => {
    latest.current = { values, version };

    if (version === null) {
      return;
    }

    dispatch({ type: "server", values, version });
    // The three fields are read as separate primitives on purpose: a new object
    // with the same text is not a new delivery.
  }, [values.title, values.summary, values.region, version]); // eslint-disable-line react-hooks/exhaustive-deps

  const edit = useCallback(
    (field: CollectionField, value: string) => dispatch({ type: "edit", field, value }),
    [],
  );
  const saved = useCallback(
    (sent: CollectionValues, savedVersion: number) =>
      dispatch({ type: "saved", sent, version: savedVersion }),
    [],
  );
  const discard = useCallback(() => dispatch({ type: "discard" }), []);

  // After a conflict: adopt what the server has now ("keep" the typed text on a
  // new version, or "load" the saved text). When the page already holds a newer
  // version than the one the curator started from, it is adopted at once; the
  // refresh then brings anything newer still. Otherwise wait for the refresh.
  const resolveConflict = useCallback(
    (kind: Intent, refresh: () => void) => {
      const known = latest.current;

      if (known.version !== null && known.version !== state.baselineVersion) {
        dispatch({ type: kind, values: known.values, version: known.version });
      } else if (known.version !== null) {
        // The wish waits in the state, tied to this version (see `awaiting`).
        dispatch({ type: "await", kind, version: known.version });
      }

      refresh();
    },
    [state.baselineVersion],
  );

  return { state, dirty: isDirty(state), edit, saved, discard, resolveConflict };
}
