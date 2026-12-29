import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { getRequestActor, logReadFailure, loginHref } from "@/app/request-actor";
import { PlaceTile } from "@/app/collections/[slug]/place-tile";
import albumStyles from "@/app/collections/[slug]/album.module.css";
import { closedUntil } from "@/features/catalog/domain/place-availability";
import { warsawToday } from "@/lib/time/warsaw-today";
import { listWantToSee } from "@/features/want-to-see/application/want-to-see";
import { formatSavedDate } from "@/features/want-to-see/domain/saved-date";
import { getWantToSeeDeps } from "@/features/want-to-see/infrastructure/want-to-see-deps";

import catalog from "../../catalog.module.css";
import styles from "../collections/collections.module.css";

// Private page: rendered on every request, never cached by a shared cache.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Chcę zobaczyć — Krajozbiór" };

export default async function WantToSeePage() {
  const actor = await getRequestActor();

  if (actor === null) {
    redirect(loginHref("/my/want-to-see"));
  }

  let result;

  try {
    result = await listWantToSee(actor, getWantToSeeDeps());
  } catch (error) {
    logReadFailure("Want-to-see read", error);
    // Handled by error.tsx next to this page: a server error with a Polish message.
    throw new Error("Want-to-see read failed");
  }

  if (result.status !== "ok") {
    redirect(loginHref("/my/want-to-see"));
  }

  const places = result.value;
  const today = warsawToday(new Date());

  return (
    <div className={`content-width-wide ${catalog.page}`}>
      <header className={catalog.header}>
        <h1>Chcę zobaczyć</h1>
        <p className={catalog.summary}>Od najnowszych.</p>
      </header>
      {places.length === 0 ? (
        <section className={styles.empty} aria-labelledby="pusto">
          <h2 id="pusto">Nie masz jeszcze zapisanych miejsc</h2>
          <p>
            Miejsca, do których chcesz kiedyś dotrzeć, zapiszesz przyciskiem „Chcę zobaczyć” na
            stronie miejsca.
          </p>
          <Link className="button button--primary" href="/search">
            Zobacz kolekcje
          </Link>
        </section>
      ) : (
        <section className={catalog.section} aria-labelledby="zapisane">
          <h2 id="zapisane">{`Zapisane miejsca (${places.length})`}</h2>
          <ol className={albumStyles.grid}>
            {places.map((place, index) => (
              <PlaceTile
                key={place.id}
                place={{
                  ...place,
                  position: index + 1,
                  closedUntil: closedUntil(place.unavailableUntil, today),
                }}
                state={place.visited ? "on_site" : "todo"}
                plain
                note={`Zapisano: ${formatSavedDate(place.savedAt)}`}
              />
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
