"use client";

import { useEffect, useRef, type ReactNode } from "react";

import styles from "./clean-copy.module.css";

// The description is shown with soft hyphens (D-79), and the forms of the site refuse them as
// hidden characters. So a copy that takes anything from the description puts the selected text
// and HTML on the clipboard without them. Any other copy stays as the browser makes it.

const SOFT_HYPHENS = /\u00ad/g;
const NOT_COPIED = "data-not-copied";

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

/** Not on the screen: `display: none`, `hidden`, a script, the inside of a folded `<details>`. */
function isHidden(element: Element): boolean {
  // An element with `display: contents` has no box of its own, but what it holds is shown.
  return !element.checkVisibility() && getComputedStyle(element).display !== "contents";
}

/**
 * The selected HTML as a copy made by the browser has it: without what is not on the screen and
 * with full addresses, so that a link works also outside the site. A cloned node has no layout,
 * so the hidden ones are marked on the page, only during this call.
 */
function selectedHtml(ranges: readonly Range[]): string {
  const hidden = [...document.body.querySelectorAll("*")].filter(
    (element) => ranges.some((range) => range.intersectsNode(element)) && isHidden(element),
  );
  const copy = document.createElement("div");

  hidden.forEach((element) => element.setAttribute(NOT_COPIED, ""));

  try {
    copy.append(...ranges.map((range) => range.cloneContents()));
  } finally {
    hidden.forEach((element) => element.removeAttribute(NOT_COPIED));
  }

  copy.querySelectorAll(`[${NOT_COPIED}]`).forEach((element) => element.remove());
  copy.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((link) => {
    link.setAttribute("href", link.href);
  });
  copy.querySelectorAll<HTMLImageElement>("img[src]").forEach((image) => {
    image.setAttribute("src", image.src);
  });

  return copy.innerHTML;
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

      const text = selectedText(selection).replace(SOFT_HYPHENS, "");
      const html = selectedHtml(ranges).replace(SOFT_HYPHENS, "");

      event.clipboardData.setData("text/plain", text);
      event.clipboardData.setData("text/html", html);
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
