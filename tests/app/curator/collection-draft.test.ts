import { describe, expect, it } from "vitest";

import {
  differingFields,
  initialDraftState,
  isDirty,
  reduceDraft,
  type CollectionValues,
  type DraftState,
} from "@/app/curator/collection-draft";

const saved: CollectionValues = { title: "Zamki", summary: "Opis", region: "pomorskie" };
const theirs: CollectionValues = { title: "Zamki Pomorza", summary: "Opis", region: "pomorskie" };

const typed = (state: DraftState, title: string) =>
  reduceDraft(state, { type: "edit", field: "title", value: title });

describe("differingFields", () => {
  it("compares line breaks as \\n and text without spaces at the ends", () => {
    const base = { ...saved, summary: "A\nB" };

    expect(differingFields({ ...base, summary: "A\r\nB\n" }, base)).toEqual([]);
    expect(differingFields({ ...base, title: " Zamki " }, base)).toEqual([]);
    expect(differingFields({ ...base, title: "Zam ki", region: "slaskie" }, base)).toEqual([
      "title",
      "region",
    ]);
  });
});

describe("the draft of the collection form", () => {
  it("1. new data from the server with nothing typed replaces everything", () => {
    const state = reduceDraft(initialDraftState(saved, 1), {
      type: "server",
      values: theirs,
      version: 2,
    });

    expect(state).toEqual(initialDraftState(theirs, 2));
    expect(isDirty(state)).toBe(false);
  });

  it("2. new data with unsaved text moves only the server side, never baselineVersion", () => {
    const start = typed(initialDraftState(saved, 1), "Moja nazwa");
    const state = reduceDraft(start, { type: "server", values: theirs, version: 2 });

    expect(state.draft.title).toBe("Moja nazwa");
    expect(state.baseline).toEqual(saved);
    expect(state.baselineVersion).toBe(1);
    expect(state.serverValues).toEqual(theirs);
    expect(state.serverVersion).toBe(2);
    expect(isDirty(state)).toBe(true);
  });

  it("2. the same data again (a refresh after the cover) keeps the text", () => {
    const start = typed(initialDraftState(saved, 1), "Moja nazwa");
    const state = reduceDraft(start, { type: "server", values: saved, version: 1 });

    expect(state).toEqual(start);
  });

  it("3. a save moves the baseline to the sent values and the new version", () => {
    const start = typed(initialDraftState(saved, 1), "Moja nazwa");
    const state = reduceDraft(start, { type: "saved", sent: start.draft, version: 2 });

    expect(state.baseline).toEqual(start.draft);
    expect(state.serverValues).toEqual(start.draft);
    expect(state.baselineVersion).toBe(2);
    expect(state.serverVersion).toBe(2);
    expect(isDirty(state)).toBe(false);
  });

  it("3. text typed while the save runs stays unsaved", () => {
    const start = typed(initialDraftState(saved, 1), "Moja nazwa");
    const sent = start.draft;
    const during = typed(start, "Moja nazwa, dalej");
    const state = reduceDraft(during, { type: "saved", sent, version: 2 });

    expect(state.draft.title).toBe("Moja nazwa, dalej");
    expect(state.baseline).toEqual(sent);
    expect(isDirty(state)).toBe(true);
  });

  it("4. stay with my changes: the new version becomes the one saves are sent with", () => {
    const start = reduceDraft(typed(initialDraftState(saved, 1), "Moja nazwa"), {
      type: "server",
      values: theirs,
      version: 2,
    });
    const state = reduceDraft(start, { type: "keep", values: theirs, version: 2 });

    expect(state.baselineVersion).toBe(2);
    expect(state.baseline).toEqual(saved);
    expect(state.draft.title).toBe("Moja nazwa");
    expect(state.serverValues).toEqual(theirs);
    expect(isDirty(state)).toBe(true);
  });

  it("5. load the saved version: everything comes from the server", () => {
    const start = typed(initialDraftState(saved, 1), "Moja nazwa");
    const state = reduceDraft(start, { type: "load", values: theirs, version: 2 });

    expect(state).toEqual(initialDraftState(theirs, 2));
  });

  it("6. discard puts the baseline back in the fields and keeps baselineVersion", () => {
    const start = reduceDraft(typed(initialDraftState(saved, 1), "Moja nazwa"), {
      type: "server",
      values: theirs,
      version: 2,
    });
    const state = reduceDraft(start, { type: "discard" });

    expect(state.draft).toEqual(saved);
    expect(state.baselineVersion).toBe(1);
    expect(isDirty(state)).toBe(false);
  });

  it("7. when the text equals the new saved text the baseline follows (the bar goes away)", () => {
    const start = typed(initialDraftState(saved, 1), "Zamki Pomorza");
    const afterServer = reduceDraft(start, { type: "server", values: theirs, version: 2 });

    expect(afterServer.baseline).toEqual(theirs);
    expect(afterServer.baselineVersion).toBe(2);
    expect(isDirty(afterServer)).toBe(false);

    const conflicted = reduceDraft(typed(initialDraftState(saved, 1), "Inna"), {
      type: "server",
      values: theirs,
      version: 2,
    });
    const typedLikeTheirs = typed(conflicted, "Zamki Pomorza");
    const kept = reduceDraft(typedLikeTheirs, { type: "keep", values: theirs, version: 2 });

    expect(isDirty(kept)).toBe(false);
    expect(kept.baselineVersion).toBe(2);
  });

  it("7. typing the text that the server has now (after staying) also ends the difference", () => {
    const conflicted = reduceDraft(
      reduceDraft(typed(initialDraftState(saved, 1), "Inna"), {
        type: "server",
        values: theirs,
        version: 2,
      }),
      { type: "keep", values: theirs, version: 2 },
    );

    expect(isDirty(conflicted)).toBe(true);

    const state = typed(conflicted, "Zamki Pomorza");

    expect(isDirty(state)).toBe(false);
    expect(state.baselineVersion).toBe(2);
  });
});

describe("the wish after a conflict (awaiting)", () => {
  const waitingToLoad = () =>
    reduceDraft(typed(initialDraftState(saved, 1), "Moja nazwa"), {
      type: "await",
      kind: "load",
      version: 1,
    });

  it("is fulfilled by the first delivery with another version", () => {
    const state = reduceDraft(waitingToLoad(), { type: "server", values: theirs, version: 2 });

    expect(state).toEqual(initialDraftState(theirs, 2));
  });

  it("stays when the delivery has the version the page held at the click", () => {
    const state = reduceDraft(waitingToLoad(), { type: "server", values: saved, version: 1 });

    expect(state.awaiting).toEqual({ kind: "load", version: 1 });
    expect(state.draft.title).toBe("Moja nazwa");
  });

  it("does not fire on a later, unrelated delivery once the curator typed again", () => {
    const state = reduceDraft(typed(waitingToLoad(), "Dalsze pisanie"), {
      type: "server",
      values: theirs,
      version: 2,
    });

    expect(state.awaiting).toBeNull();
    expect(state.draft.title).toBe("Dalsze pisanie");
    expect(state.baselineVersion).toBe(1);
  });

  it("does not fire after a discard or a save", () => {
    const discarded = reduceDraft(waitingToLoad(), { type: "discard" });
    const savedState = reduceDraft(waitingToLoad(), {
      type: "saved",
      sent: { ...saved, title: "Moja nazwa" },
      version: 2,
    });

    expect(discarded.awaiting).toBeNull();
    expect(savedState.awaiting).toBeNull();
  });

  it("keep moves the version saves are sent with when the delivery arrives", () => {
    const start = reduceDraft(typed(initialDraftState(saved, 1), "Moja nazwa"), {
      type: "await",
      kind: "keep",
      version: 1,
    });
    const state = reduceDraft(start, { type: "server", values: theirs, version: 2 });

    expect(state.draft.title).toBe("Moja nazwa");
    expect(state.baselineVersion).toBe(2);
    expect(state.awaiting).toBeNull();
  });
});
