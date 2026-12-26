"use client";

import { useEffect, useRef, type ReactNode } from "react";

import styles from "./clean-copy.module.css";

// The description is shown with soft hyphens (D-79), and the forms of the site refuse them as
// hidden characters. So a copy that takes anything from the description puts the selected text
// and HTML on the clipboard without them. Any other copy stays as the browser makes it.

const SOFT_HYPHENS = /\u00ad/g;

/**
 * The selected text with its own letters. `toString()` gives them as `text-transform` shows them
 * ("OPIS"), a copy made by the browser does not ("Opis"). The class is on the page only during
 * this call, so nothing is painted with it.
 */
function selectedText(selection: Selection): string {
  const page = document.documentElement;

  page.classList.add(styles.ownLetters!);

  try {
    return selection.toString();
  } finally {
    page.classList.remove(styles.ownLetters!);
  }
}

export function CleanCopy({
  className,
  children,
}: Readonly<{ className?: string; children: ReactNode }>) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function copyWithoutSoftHyphens(event: ClipboardEvent) {
      const selection = window.getSelection();
      const container = ref.current;

      if (selection === null || selection.isCollapsed || container === null) {
        return;
      }

      const ranges = Array.from({ length: selection.rangeCount }, (_, index) =>
        selection.getRangeAt(index),
      );

      if (
        event.clipboardData === null ||
        !ranges.some((range) => range.intersectsNode(container))
      ) {
        return;
      }

      const copy = document.createElement("div");

      copy.append(...ranges.map((range) => range.cloneContents()));
      // What is not on the screen is not copied: scripts and the folded parts.
      copy
        .querySelectorAll("script, style, template, details:not([open]) > :not(summary)")
        .forEach((node) => node.remove());

      event.clipboardData.setData("text/plain", selectedText(selection).replace(SOFT_HYPHENS, ""));
      event.clipboardData.setData("text/html", copy.innerHTML.replace(SOFT_HYPHENS, ""));
      event.preventDefault();
    }

    document.addEventListener("copy", copyWithoutSoftHyphens);

    return () => document.removeEventListener("copy", copyWithoutSoftHyphens);
  }, []);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
