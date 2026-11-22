// State of the "Dane kolekcji" form of the curator editor (E1-S8, DT-S8-1/2).
//
// Four things are kept apart, so typed text survives a reload of the page:
// - `baseline` / `baselineVersion`: the values the curator started from and the
//   version of the collection they come from. "Unsaved changes" are measured
//   against `baseline`, and a save sends `baselineVersion` (so the server still
//   notices that someone else saved in between: 409 `stale_version`);
// - `serverValues` / `serverVersion`: what the server delivered last;
// - `draft`: what is in the fields now.

export type CollectionValues = Readonly<{ title: string; summary: string; region: string }>;

export type CollectionField = keyof CollectionValues;

export type DraftState = Readonly<{
  baseline: CollectionValues;
  baselineVersion: number | null;
  serverValues: CollectionValues;
  serverVersion: number | null;
  draft: CollectionValues;
}>;

export type DraftAction =
  | Readonly<{ type: "edit"; field: CollectionField; value: string }>
  /** New data from the server (props after `router.refresh()`): transitions 1, 2 and 7. */
  | Readonly<{ type: "server"; values: CollectionValues; version: number }>
  /** A save succeeded (transition 3): `sent` are the values that went out. */
  | Readonly<{ type: "saved"; sent: CollectionValues; version: number }>
  /** Conflict, "Zostań przy moich zmianach" (transition 4). */
  | Readonly<{ type: "keep"; values: CollectionValues; version: number }>
  /** Conflict, "Wczytaj zapisaną wersję" (transition 5). */
  | Readonly<{ type: "load"; values: CollectionValues; version: number }>
  /** "Odrzuć zmiany" (transition 6). */
  | Readonly<{ type: "discard" }>;

const lines = (text: string) => text.replace(/\r\n?/g, "\n");

/** A value as the server stores it: line breaks as `\n`, no spaces at the ends. */
export const normalizeTitle = (text: string) => text.trim();
export const normalizeSummary = (text: string) => lines(text).trim();

/** Fields (after the normalization of the server) that differ between two value sets. */
export function differingFields(a: CollectionValues, b: CollectionValues): CollectionField[] {
  const fields: CollectionField[] = [];

  if (normalizeTitle(a.title) !== normalizeTitle(b.title)) {
    fields.push("title");
  }

  if (normalizeSummary(a.summary) !== normalizeSummary(b.summary)) {
    fields.push("summary");
  }

  if (a.region !== b.region) {
    fields.push("region");
  }

  return fields;
}

/** True when the fields differ from the saved values (DT-S8-1). */
export const differsFromSaved = (fields: CollectionValues, saved: CollectionValues) =>
  differingFields(fields, saved).length > 0;

export function initialDraftState(values: CollectionValues, version: number | null): DraftState {
  return {
    baseline: values,
    baselineVersion: version,
    serverValues: values,
    serverVersion: version,
    draft: values,
  };
}

/** Unsaved changes: the draft differs from the baseline. */
export const isDirty = (state: DraftState) => differsFromSaved(state.draft, state.baseline);

// Transition 7: when the draft equals what the server has, there is nothing to
// save, so the baseline moves there and the bar goes away.
function reconcile(state: DraftState): DraftState {
  return !differsFromSaved(state.draft, state.serverValues)
    ? { ...state, baseline: state.serverValues, baselineVersion: state.serverVersion }
    : state;
}

export function reduceDraft(state: DraftState, action: DraftAction): DraftState {
  switch (action.type) {
    case "edit":
      // Typing the text that is saved now ends the difference (transition 7 also on a keystroke).
      return reconcile({
        ...state,
        draft: { ...state.draft, [action.field]: action.value },
      });

    case "server": {
      if (!isDirty(state)) {
        return initialDraftState(action.values, action.version);
      }

      // Unsaved changes stay; `baseline` and `baselineVersion` do not move, so
      // the next save is checked against the version the curator started from.
      return reconcile({ ...state, serverValues: action.values, serverVersion: action.version });
    }

    case "saved":
      return {
        ...state,
        baseline: action.sent,
        baselineVersion: action.version,
        serverValues: action.sent,
        serverVersion: action.version,
      };

    case "keep":
      return reconcile({
        ...state,
        serverValues: action.values,
        serverVersion: action.version,
        baselineVersion: action.version,
      });

    case "load":
      return initialDraftState(action.values, action.version);

    case "discard":
      return { ...state, draft: state.baseline };
  }
}
