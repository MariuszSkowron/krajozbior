// Which clicks the guard of leaving the editor stops (E1-S8, DT-S8-5 b). Next has
// no global block of route changes, so the guard listens to clicks on links
// while there are unsaved changes and asks first. This is the decision alone, so
// it can be tested without a page.

export type ClickInfo = Readonly<{
  /** `MouseEvent.button`: 0 is the main button. */
  button: number;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  /** The `a` element that was clicked (or contains the target); null when there is none. */
  link: Readonly<{ href: string; target: string; download: boolean }> | null;
  /** Address of the current page. */
  location: string;
}>;

export type ClickDecision =
  | Readonly<{ intercept: false }>
  /** `destination` is the path (with query and hash) to give to the router. */
  | Readonly<{ intercept: true; destination: string }>;

const PASS: ClickDecision = { intercept: false };

export function decideClick(click: ClickInfo): ClickDecision {
  if (
    click.defaultPrevented ||
    click.button !== 0 ||
    click.ctrlKey ||
    click.metaKey ||
    click.shiftKey ||
    click.altKey ||
    click.link === null ||
    click.link.download ||
    (click.link.target !== "" && click.link.target !== "_self")
  ) {
    return PASS;
  }

  let target: URL;
  let here: URL;

  try {
    target = new URL(click.link.href);
    here = new URL(click.location);
  } catch {
    return PASS;
  }

  // Another domain, or `mailto:` and the like: the browser asks itself (`beforeunload`).
  if (
    (target.protocol !== "http:" && target.protocol !== "https:") ||
    target.origin !== here.origin
  ) {
    return PASS;
  }

  // The same page (a jump to an anchor, e.g. "Przejdź do treści"): nothing is left.
  if (target.pathname === here.pathname && target.search === here.search) {
    return PASS;
  }

  return { intercept: true, destination: `${target.pathname}${target.search}${target.hash}` };
}
