// The rules of leaving-guard.tsx, without the browser.

type Place = Pick<Location, "origin" | "pathname" | "search">;

/** The part of `NavigateEvent` (Navigation API) the guard reads; TypeScript does not know it yet. */
export type NavigateEventLike = Readonly<{
  cancelable: boolean;
  userInitiated: boolean;
  navigationType: string;
  destination: Readonly<{ url: string; sameDocument: boolean }>;
}>;

function read(address: string): URL | null {
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

const samePage = (url: URL, current: Place) =>
  url.origin === current.origin &&
  url.pathname === current.pathname &&
  url.search === current.search;

/** Whether a click on `link` opens another page in this tab, with the browser doing it. */
export function leavesDocument(
  link: Pick<HTMLAnchorElement, "href" | "target" | "download">,
  event: Pick<
    MouseEvent,
    "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "defaultPrevented"
  >,
  current: Place,
): boolean {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    (link.target !== "" && link.target !== "_self") ||
    link.download !== ""
  ) {
    return false;
  }

  const url = read(link.href);

  // `mailto:` opens another program, a fragment moves inside the page: nothing is left behind.
  return url !== null && /^https?:$/.test(url.protocol) && !samePage(url, current);
}

/** Whether a script opens the current page anew. A reload asked by the user is not that. */
export function reopensDocument(event: NavigateEventLike, current: Place): boolean {
  const url = read(event.destination.url);

  return (
    event.cancelable &&
    !event.userInitiated &&
    !event.destination.sameDocument &&
    (event.navigationType === "push" || event.navigationType === "replace") &&
    url !== null &&
    samePage(url, current)
  );
}
