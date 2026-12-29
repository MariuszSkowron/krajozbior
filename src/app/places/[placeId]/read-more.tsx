"use client";

import type { ReactNode, SyntheticEvent } from "react";

// „Czytaj dalej” po pierwszym akapicie opisu (D-79). To natywne `<details>`, więc działa także
// bez skryptu, a cały tekst jest w stronie. Skrypt dokłada tylko jedno: po otwarciu fokus
// przechodzi na drugi akapit, bez przewijania (przycisk znika, więc fokus by zginął).
export function ReadMore({
  className,
  children,
}: Readonly<{ className?: string; children: ReactNode }>) {
  function focusRest(event: SyntheticEvent<HTMLDetailsElement>) {
    const details = event.currentTarget;

    // Lista źródeł w środku też jest `<details>`; jej otwarcie nie przenosi fokusu.
    if (event.target === details && details.open) {
      details.querySelector<HTMLElement>("p[tabindex]")?.focus({ preventScroll: true });
    }
  }

  return (
    <details className={className} onToggle={focusRest}>
      <summary>Czytaj dalej</summary>
      {children}
    </details>
  );
}
