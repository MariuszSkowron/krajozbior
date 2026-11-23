import { describe, expect, it, vi } from "vitest";

import { ConfirmDialog } from "@/app/curator/confirm-dialog";
import { differsFromSaved, LoadSavedDialog } from "@/app/curator/unsaved-changes";

const saved = { title: "Zamki", summary: "Linia 1\nLinia 2", region: "pomorskie" };

describe("differsFromSaved", () => {
  it("is false for the saved values, also when the browser sends CRLF line breaks", () => {
    expect(differsFromSaved(saved, saved)).toBe(false);
    expect(differsFromSaved({ ...saved, summary: "Linia 1\r\nLinia 2" }, saved)).toBe(false);
  });

  it("ignores spaces at the ends of the text, as the server trims them", () => {
    expect(
      differsFromSaved(
        { title: " Zamki ", summary: "Linia 1\nLinia 2\n", region: "pomorskie" },
        saved,
      ),
    ).toBe(false);
    expect(differsFromSaved({ ...saved, title: "Zam ki" }, saved)).toBe(true);
  });

  it("is true when any field changed", () => {
    expect(differsFromSaved({ ...saved, title: "Zamki!" }, saved)).toBe(true);
    expect(differsFromSaved({ ...saved, summary: "inny" }, saved)).toBe(true);
    expect(differsFromSaved({ ...saved, region: "slaskie" }, saved)).toBe(true);
  });
});

describe("LoadSavedDialog (the question before the saved text replaces the typed one)", () => {
  type Node = { type: unknown; props: Record<string, unknown> };

  const question = (onConfirm = vi.fn()) =>
    LoadSavedDialog({ open: true, onClose: vi.fn(), onConfirm }) as unknown as Node;

  it("is the shared ConfirmDialog, not window.confirm, with the safe choice first", () => {
    const element = question();
    const actions = element.props.actions as { label: string; variant: string }[];

    expect(element.type).toBe(ConfirmDialog);
    expect(element.props.title).toBe("Wczytać zapisaną wersję?");
    expect(actions.map((action) => action.label)).toEqual([
      "Wróć do edycji",
      "Wczytaj zapisaną wersję",
    ]);
    expect(actions[1]!.variant).toBe("danger");
  });

  it("loads only through the second button", () => {
    const onConfirm = vi.fn();
    const actions = question(onConfirm).props.actions as { onClick: () => void }[];

    actions[0]!.onClick();
    expect(onConfirm).not.toHaveBeenCalled();

    actions[1]!.onClick();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("says what is lost", () => {
    expect(question().props.children).toEqual(
      expect.objectContaining({ props: { children: "Wpisane zmiany przepadną." } }),
    );
  });
});
