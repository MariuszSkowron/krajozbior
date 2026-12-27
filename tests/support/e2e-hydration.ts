import type { Page } from "@playwright/test";

// Czeka, aż React zahaczy się w strukturze strony (hydratacja), czyli aż przyciski i formularze
// zaczną reagować. Zastępuje `waitForLoadState("networkidle")`, które zależy od ruchu w sieci
// (kafelki mapy, prefetch Next.js) i przy obciążeniu przekracza limit czasu bez żadnej usterki.
// React zapisuje w węzłach DOM klucz `__reactFiber$…` dopiero podczas hydratacji, więc jego
// obecność w `<main>` jest wprost sygnałem „strona jest interaktywna”.
// Treść strony z własnym `loading.tsx` hydratuje się później niż powłoka: przychodzi ukryta za
// `<main>`, a React odsłania ją po chwili w miejscu `<template id="B:…">`. Dlatego czekamy też, aż
// znikną te znaczniki i ożyje każde pole formularza. Hydratacja w trakcie `fill` gubiła zaznaczenie
// i zostawiała starą treść pola. Ukrytych pól nie liczymy: do formularza z akcją serwera React
// dokłada własne (`$ACTION_ID_…`) i nigdy ich nie hydratuje.
export async function waitForHydration(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const hydrated = (node: Element) =>
      Object.keys(node).some((key) => key.startsWith("__reactFiber$"));
    const root = document.querySelector("main") ?? document.body;

    return (
      document.readyState !== "loading" &&
      document.querySelector('template[id^="B:"]') === null &&
      hydrated(root) &&
      [...root.querySelectorAll('input:not([type="hidden"]), select, textarea')].every(hydrated)
    );
  });
}
