"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { rememberSaveIntent } from "./save-intent-marker";

// A link of the guest panel ("Tak, zakładam konto", "Mam konto"). The click leaves the marker that
// lets the collection save itself after the return (see `save-intent-marker.ts`).
export function SaveIntentLink({
  href,
  collectionId,
  className,
  children,
}: Readonly<{ href: string; collectionId: string; className: string; children: ReactNode }>) {
  return (
    <Link className={className} href={href} onClick={() => rememberSaveIntent(collectionId)}>
      {children}
    </Link>
  );
}
