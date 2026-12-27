"use client";

import { useEffect } from "react";

import { leavesDocument, reopensDocument, type NavigateEventLike } from "./leaving";

// How long a click on a plain link counts. A page that has not come by then is not coming.
const LEAVING_LIMIT_MS = 30_000;

// A plain link touched while the page reads itself again (`router.refresh()` after a visit or a
// save). Safari breaks that request as soon as the link is touched, Next.js answers a broken request
// by opening the current page anew, and this later navigation would win over the link: the explorer
// stays where they were and loses the message of the visit. The guard drops only that navigation.
// Links of the footer stay plain on purpose (site-footer.tsx), so they cannot become `<Link>`.
// A browser without the Navigation API (Safari before 26.2) behaves as before.
export function LeavingGuard() {
  useEffect(() => {
    const navigation = (window as { navigation?: EventTarget }).navigation;

    if (navigation === undefined) {
      return;
    }

    let leavingUntil = 0;

    // On the window, after React: a click taken over by `<Link>` is already prevented. The last link
    // decides: one that stays here, or one of the application, ends the leaving. WebKit says of a
    // touched link too that no user started it, so the guard cannot tell it by the event.
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;

      if (link instanceof HTMLAnchorElement) {
        leavingUntil = leavesDocument(link, event, window.location)
          ? Date.now() + LEAVING_LIMIT_MS
          : 0;
      }
    };
    const onNavigate = (event: Event) => {
      if (
        Date.now() < leavingUntil &&
        reopensDocument(event as unknown as NavigateEventLike, window.location)
      ) {
        event.preventDefault();
      }
    };
    // Back from the other page, with this one kept in memory.
    const onPageShow = () => {
      leavingUntil = 0;
    };

    window.addEventListener("click", onClick);
    window.addEventListener("pageshow", onPageShow);
    navigation.addEventListener("navigate", onNavigate);

    return () => {
      window.removeEventListener("click", onClick);
      window.removeEventListener("pageshow", onPageShow);
      navigation.removeEventListener("navigate", onNavigate);
    };
  }, []);

  return null;
}
