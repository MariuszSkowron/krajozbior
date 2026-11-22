"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { SAVE_BUTTON_ID } from "./unsaved-ids";

// The editor of a collection keeps its text in the form fields. The form tells
// the rest of the screen (the bar, the guard of leaving, the publication
// section) whether the fields differ from what is saved, and hands over the two
// things they may ask of it: save, and discard the typed text (DT-S8-3).

export type FormActions = Readonly<{
  /** Sends the form; resolves with true after a save, false after a refusal or an error. */
  save: () => Promise<boolean>;
  discard: () => void;
}>;

type UnsavedChanges = Readonly<{
  dirty: boolean;
  setDirty: (dirty: boolean) => void;
  /** A save is running (the buttons of the bar wait). */
  pending: boolean;
  setPending: (pending: boolean) => void;
  /** "create": a form of a new collection (the bar offers to create it). */
  mode: "create" | "edit";
  registerActions: (actions: FormActions | null) => void;
  save: () => Promise<boolean>;
  discard: () => void;
}>;

const UnsavedChangesContext = createContext<UnsavedChanges>({
  dirty: false,
  setDirty: () => undefined,
  pending: false,
  setPending: () => undefined,
  mode: "edit",
  registerActions: () => undefined,
  save: async () => false,
  discard: () => undefined,
});

export function UnsavedChangesProvider({
  mode = "edit",
  children,
}: Readonly<{ mode?: "create" | "edit"; children: ReactNode }>) {
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  const actions = useRef<FormActions | null>(null);

  const registerActions = useCallback((next: FormActions | null) => {
    actions.current = next;
  }, []);
  const save = useCallback(async () => (await actions.current?.save()) ?? false, []);
  const discard = useCallback(() => actions.current?.discard(), []);

  const value = useMemo(
    () => ({ dirty, setDirty, pending, setPending, mode, registerActions, save, discard }),
    [dirty, pending, mode, registerActions, save, discard],
  );

  return <UnsavedChangesContext value={value}>{children}</UnsavedChangesContext>;
}

export const useUnsavedChanges = () => useContext(UnsavedChangesContext);

export const UNSAVED_FIRST_MESSAGE = "Najpierw zapisz zmiany w danych kolekcji.";

export const GO_TO_SAVE_LABEL = "Przejdź do zapisu";
export const UNSAVED_BADGE = "Masz niezapisane zmiany";
export const RESTORED_MESSAGE = "Przywrócono zapisaną wersję.";

export {
  BAR_SAVE_BUTTON_ID,
  DETAILS_HEADING_ID,
  FIRST_FIELD_ID,
  FORM_ID,
  SAVE_BUTTON_ID,
} from "./unsaved-ids";

/** Moves the focus to the save button of the form (the browser scrolls it into view). */
export function focusSaveButton() {
  document.getElementById(SAVE_BUTTON_ID)?.focus();
}

export { differsFromSaved } from "./collection-draft";

const UNSAVED_RELOAD_QUESTION =
  "Niezapisany tekst zniknie po wczytaniu aktualnej wersji. Wczytać mimo to?";

/** Asks before unsaved text is thrown away; no question when there is none. */
export function confirmDiscard(dirty: boolean): boolean {
  return !dirty || window.confirm(UNSAVED_RELOAD_QUESTION);
}
