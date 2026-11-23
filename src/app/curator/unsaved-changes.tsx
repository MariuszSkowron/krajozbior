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

import { ConfirmDialog } from "./confirm-dialog";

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
  /**
   * The newest version of the collection the form got from the server (a save answers with it
   * before the page is refreshed); null until the form says. Publication sends the larger of
   * this and the version of the page.
   */
  knownVersion: number | null;
  setKnownVersion: (version: number | null) => void;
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
  knownVersion: null,
  setKnownVersion: () => undefined,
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
  const [knownVersion, setKnownVersion] = useState<number | null>(null);
  const actions = useRef<FormActions | null>(null);

  const registerActions = useCallback((next: FormActions | null) => {
    actions.current = next;
  }, []);
  const save = useCallback(async () => (await actions.current?.save()) ?? false, []);
  const discard = useCallback(() => actions.current?.discard(), []);

  const value = useMemo(
    () => ({
      dirty,
      setDirty,
      knownVersion,
      setKnownVersion,
      pending,
      setPending,
      mode,
      registerActions,
      save,
      discard,
    }),
    [dirty, knownVersion, pending, mode, registerActions, save, discard],
  );

  return <UnsavedChangesContext value={value}>{children}</UnsavedChangesContext>;
}

export const useUnsavedChanges = () => useContext(UnsavedChangesContext);

export const UNSAVED_FIRST_MESSAGE = "Najpierw zapisz albo odrzuć zmiany w danych kolekcji.";

export const UNSAVED_BADGE = "Masz niezapisane zmiany";
export const RESTORED_MESSAGE = "Przywrócono ostatnio zapisaną treść.";

export {
  BAR_SAVE_BUTTON_ID,
  DETAILS_HEADING_ID,
  FIRST_FIELD_ID,
  FORM_ID,
  SAVE_BUTTON_ID,
} from "./unsaved-ids";

export { differsFromSaved } from "./collection-draft";

/** The question before the typed text is replaced by the saved one (DT-S8-4). */
export function LoadSavedDialog({
  open,
  onClose,
  onConfirm,
}: Readonly<{ open: boolean; onClose: () => void; onConfirm: () => void }>) {
  return (
    <ConfirmDialog
      open={open}
      title="Wczytać zapisaną wersję?"
      onClose={onClose}
      actions={[
        { label: "Wróć do edycji", variant: "outline", onClick: () => undefined },
        { label: "Wczytaj zapisaną wersję", variant: "danger", onClick: onConfirm },
      ]}
    >
      <p>Wpisane zmiany przepadną.</p>
    </ConfirmDialog>
  );
}
