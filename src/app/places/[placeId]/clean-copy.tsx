"use client";

import { useEffect } from "react";

import styles from "./clean-copy.module.css";

// The description is shown with soft hyphens (D-79), and the forms of the site refuse them as
// hidden characters. So a selection with soft hyphens in it goes to the clipboard, as text and
// as HTML, without them. Any other copy stays as the browser makes it.

const SOFT_HYPHEN = "\u00ad";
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
 * The selected HTML without what is not on the screen and with full addresses, so that a link
 * works also outside the site. A cloned node has no layout, so the hidden ones are marked on the
 * page, only during this call.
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
  // A text that was pasted does not fold, and an editor would show "Details" where „Czytaj dalej”
  // was. What the element held stays.
  copy.querySelectorAll("details").forEach((element) => element.replaceWith(...element.childNodes));
  copy.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((link) => {
    link.setAttribute("href", link.href);
  });
  copy.querySelectorAll<HTMLImageElement>("img[src]").forEach((image) => {
    image.setAttribute("src", image.src);
  });

  return copy.innerHTML;
}

function copyWithoutSoftHyphens(event: ClipboardEvent) {
  const selection = window.getSelection();

  if (selection === null || event.clipboardData === null) {
    return;
  }

  const ranges = Array.from({ length: selection.rangeCount }, (_, index) =>
    selection.getRangeAt(index),
  );

  if (!ranges.some((range) => range.toString().includes(SOFT_HYPHEN))) {
    return;
  }

  const text = selectedText(selection).replaceAll(SOFT_HYPHEN, "");
  const html = selectedHtml(ranges).replaceAll(SOFT_HYPHEN, "");

  event.clipboardData.setData("text/plain", text);
  event.clipboardData.setData("text/html", html);
  event.preventDefault();
}

/** Shows nothing; while it is on a page, a copy made there has no soft hyphens. */
export function CleanCopy() {
  useEffect(() => {
    document.addEventListener("copy", copyWithoutSoftHyphens);

    return () => document.removeEventListener("copy", copyWithoutSoftHyphens);
  }, []);

  return null;
}
