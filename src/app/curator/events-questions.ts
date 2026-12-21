// The texts of the actions of an event card (spec E6, fixes before the first event): the window
// of the question that precedes each action (one `<dialog>` serves the three) and the label of a
// button while its action runs (D-71: as few words as the sense allows).

export type Question = "announce" | "cancel" | "delete";

export const QUESTIONS: Readonly<
  Record<Question, Readonly<{ title: string; text: string; confirm: string; danger: boolean }>>
> = {
  announce: {
    title: "Ogłosić wydarzenie?",
    text: "Odkrywcy zobaczą je na stronie kolekcji. Ogłoszonego wydarzenia nie usuniesz, możesz je tylko odwołać.",
    confirm: "Ogłoś wydarzenie",
    danger: false,
  },
  cancel: {
    title: "Odwołać wydarzenie?",
    text: "Odwołania nie cofniesz. Przyznane karty zostają.",
    confirm: "Odwołaj wydarzenie",
    danger: true,
  },
  delete: {
    title: "Usunąć szkic?",
    text: "Tego nie da się cofnąć.",
    confirm: "Usuń szkic",
    danger: true,
  },
};

/** The label of "Zapisz szkic", "Zapisz zmiany" and "Zapisz miejsca" while the save runs (T-28). */
export const SAVE_PENDING_LABEL = "Zapisuję…";

export const PENDING_LABELS: Readonly<Record<Question, string>> = {
  announce: "Ogłaszam…",
  cancel: "Odwołuję…",
  delete: "Usuwam…",
};
