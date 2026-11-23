"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { ConfirmDialog } from "./confirm-dialog";
import { decideClick } from "./navigation-guard";
import { useUnsavedChanges } from "./unsaved-changes";

type Leaving = Readonly<{ destination: string; link: HTMLElement }>;

// Guard of leaving the editor with unsaved changes (E1-S8, DT-S8-5). Two layers,
// both on only while there is something unsaved (a standing `beforeunload`
// switches off the quick return from the cache in some browsers):
// - `beforeunload`: refresh, closing the tab, typing an address, another domain;
//   the browser asks with its own window;
// - a click on a link inside the application: a dialog of ours, then the router.
// The Back button of the browser cannot be stopped from here (router of Next).
export function UnsavedGuard() {
  const router = useRouter();
  const { dirty, save } = useUnsavedChanges();
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  const detach = useRef<(() => void) | null>(null);
  // Set when the dialog closes because the curator goes on: the focus is not given back.
  const going = useRef(false);

  useEffect(() => {
    if (!dirty) {
      return;
    }

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      const decision = decideClick({
        button: event.button,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        defaultPrevented: event.defaultPrevented,
        link:
          link === null
            ? null
            : {
                href: link.href,
                target: link.getAttribute("target") ?? "",
                download: link.hasAttribute("download"),
              },
        location: window.location.href,
      });

      if (decision.intercept && link !== null) {
        // The capture phase runs before the link of Next sees the click, and the
        // link does not navigate when the click is already handled.
        event.preventDefault();
        setLeaving({ destination: decision.destination, link });
      }
    };
    const off = () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };

    document.addEventListener("click", onClick, true);
    window.addEventListener("beforeunload", onBeforeUnload);
    detach.current = off;

    return () => {
      off();
      detach.current = null;
    };
  }, [dirty]);

  function go(destination: string) {
    // Both listeners go first: an address that ends in a full reload must not
    // make the browser ask a second time.
    going.current = true;
    detach.current?.();
    router.push(destination);
  }

  return (
    <ConfirmDialog
      open={leaving !== null}
      title="Masz niezapisane zmiany"
      onClose={() => {
        const link = leaving?.link;

        setLeaving(null);

        // Safari does not focus a link clicked with the mouse, so the browser
        // cannot be trusted to give the focus back to it.
        if (!going.current) {
          link?.focus();
        }

        going.current = false;
      }}
      actions={[
        { label: "Wróć do edycji", variant: "outline", onClick: () => undefined },
        {
          label: "Zapisz i wyjdź",
          variant: "primary",
          onClick: () => {
            const destination = leaving?.destination;

            // The dialog closes now but the curator goes on: the focus is not given back
            // to the link first (it would jump twice). A refused save takes this back.
            going.current = true;
            void save().then((saved) => {
              if (saved && destination !== undefined) {
                go(destination);
              } else {
                going.current = false;
              }
            });
          },
        },
        {
          label: "Wyjdź bez zapisywania",
          variant: "danger",
          onClick: () => {
            if (leaving !== null) {
              go(leaving.destination);
            }
          },
        },
      ]}
    >
      <p>Jeśli wyjdziesz teraz, zmiany w danych kolekcji przepadną.</p>
    </ConfirmDialog>
  );
}
