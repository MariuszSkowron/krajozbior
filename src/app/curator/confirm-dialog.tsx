"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

import styles from "./curator.module.css";

export type ConfirmAction = Readonly<{
  label: string;
  onClick: () => void;
  variant: "primary" | "outline" | "danger";
}>;

type ConfirmDialogProps = Readonly<{
  open: boolean;
  title: string;
  children: ReactNode;
  /** The first one gets the focus when the dialog opens (the browser picks it): the safe choice goes first. */
  actions: readonly ConfirmAction[];
  /** The dialog was closed: by a button, or by Esc. */
  onClose: () => void;
}>;

// A question before something that cannot be taken back: the native `dialog`
// opened with `showModal()` (trap of the focus and Esc come from the browser).
// A button closes the dialog first and then runs its action, so the action may
// move the focus itself.
export function ConfirmDialog({ open, title, children, actions, onClose }: ConfirmDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const headingId = useId();

  useEffect(() => {
    const dialog = ref.current;

    if (dialog === null) {
      return;
    }

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog ref={ref} className={styles.dialog} aria-labelledby={headingId} onClose={onClose}>
      <h2 id={headingId}>{title}</h2>
      {children}
      <div className={styles.actions}>
        {actions.map((action) => (
          <button
            key={action.label}
            type="button"
            className={`button button--${action.variant}`}
            onClick={() => {
              ref.current?.close();
              action.onClick();
            }}
          >
            {action.label}
          </button>
        ))}
      </div>
    </dialog>
  );
}
