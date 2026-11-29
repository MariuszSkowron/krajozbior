"use client";

import { useEffect } from "react";

import { createPageFlag } from "../page-flag";

// Strona kolekcji albo miejsca mówi menu, że należy do „Moich kolekcji” zalogowanego odkrywcy
// (kolekcja zapisana, miejsce otwarte z zapisanej kolekcji). Menu stoi w układzie, więc
// dostaje to przez wspólną flagę, nie przez props.
export const collectionContext = createPageFlag();

export function CollectionContext({ active }: Readonly<{ active: boolean }>) {
  useEffect(() => {
    collectionContext.set(active);

    return () => collectionContext.set(false);
  }, [active]);

  return null;
}
