"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { useHydrated } from "@/app/use-hydrated";
import { safeReturnTo } from "@/features/identity/domain/return-to";
import { MAX_WANT_TO_SEE_LISTED } from "@/features/want-to-see/domain/limits";

import { placeHref } from "./place-context";
import styles from "./visit-confirmation.module.css";

// onChange tells the parent the new state, so it can keep it when this button is unmounted.
// collectionSlug: the collection the page was opened from, kept in the way back after signing in.
type Props = {
  placeId: string;
  initialWanted: boolean;
  onChange?: (wanted: boolean) => void;
  collectionSlug?: string;
};

const MESSAGES: Record<number, string> = {
  401: "Zaloguj się, żeby zmienić listę.",
  404: "To miejsce nie jest już dostępne.",
  409: `Na liście „Chcę zobaczyć” masz już ${MAX_WANT_TO_SEE_LISTED} miejsc. Usuń któreś, żeby dodać nowe.`,
  429: "Za dużo prób. Spróbuj za chwilę.",
};

// Adds the place to the "Chcę zobaczyć" list or removes it through the route
// (PUT / DELETE, same origin). It sits in the box of the visit button, so it is
// also there under the message "poza promieniem" (spec R-02). The list is
// idempotent, so a repeated click never fails.
export function WantToSeeButton({ placeId, initialWanted, onChange, collectionSlug }: Props) {
  const hydrated = useHydrated();
  const router = useRouter();
  const [wanted, setWanted] = useState(initialWanted);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);
  const [expired, setExpired] = useState(false);

  async function toggle() {
    setPending(true);
    setError(null);
    setExpired(false);

    try {
      const response = await fetch(`/api/me/want-to-see/${placeId}`, {
        method: wanted ? "DELETE" : "PUT",
      });

      if (response.ok) {
        setWanted(!wanted);
        setRemoved(wanted);
        onChange?.(!wanted);
        // Zapis idzie zwykłą trasą, więc router o nim nie wie: bez odświeżenia „Wstecz” pokazuje
        // listę zapamiętaną sprzed zmiany.
        router.refresh();
      } else {
        setError(MESSAGES[response.status] ?? "Nie udało się zapisać zmiany. Spróbuj ponownie.");
        setExpired(response.status === 401);
      }
    } catch {
      setError("Brak połączenia. Spróbuj ponownie.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={styles.wantToSee}>
      <button
        type="button"
        className="button button--outline"
        disabled={pending || !hydrated}
        aria-busy={pending}
        onClick={() => void toggle()}
      >
        {wanted ? "Usuń z „Chcę zobaczyć”" : "Chcę zobaczyć"}
      </button>
      <p className={styles.feedback} role={error === null ? "status" : "alert"}>
        {error ??
          (wanted
            ? "Zapisane w „Chcę zobaczyć”."
            : removed
              ? "Usunięto z listy „Chcę zobaczyć”."
              : "")}
        {expired ? (
          <>
            {" "}
            <Link
              href={`/login?returnTo=${encodeURIComponent(
                safeReturnTo(
                  collectionSlug === undefined
                    ? `/places/${placeId}`
                    : placeHref(placeId, collectionSlug),
                ),
              )}`}
            >
              Zaloguj się ponownie
            </Link>
            .
          </>
        ) : null}
      </p>
    </div>
  );
}
