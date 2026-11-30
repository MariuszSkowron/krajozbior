"use client";

import { useEffect, useRef, type ReactNode } from "react";

const DIGEST_STATE_ID = "digest-state";

/**
 * Tekst stanu e-maila o zgłoszeniach. Po przełączeniu akcja serwera przekierowuje na
 * `#digest-state`, ale nawigacja Next.js tylko przewija do kotwicy i nie rusza fokusu.
 * Dlatego po powrocie z akcji (kotwica w adresie) fokus przenosimy tu sami: osoba
 * z klawiaturą zostaje przy przełączniku, a czytnik odczytuje nowy stan (`aria-live`).
 */
export function DigestState({
  enabled,
  className,
  children,
}: Readonly<{ enabled: boolean; className: string; children: ReactNode }>) {
  const ref = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (window.location.hash === `#${DIGEST_STATE_ID}`) {
      ref.current?.focus();
    }
  }, [enabled]);

  return (
    <p ref={ref} id={DIGEST_STATE_ID} className={className} aria-live="polite" tabIndex={-1}>
      {children}
    </p>
  );
}
