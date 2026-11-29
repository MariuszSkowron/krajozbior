"use client";

import type { ReactNode } from "react";

import { createPageFlag } from "@/app/page-flag";

// Gdy wizyta jest już zapisana, a strona jeszcze się nie odświeżyła, lista „Kolekcje z tym
// miejscem” ma stare liczniki i powtarza kolekcje z „Twoich kolekcji z tym miejscem”. Do końca
// odświeżenia lista jest ukryta (`hidden`).
export const visitRefreshing = createPageFlag();

export function HiddenWhileRefreshing({
  className,
  children,
}: Readonly<{ className: string; children: ReactNode }>) {
  const refreshing = visitRefreshing.use();

  return (
    <div className={className} hidden={refreshing}>
      {children}
    </div>
  );
}
