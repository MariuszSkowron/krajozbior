import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getRequestActor, logReadFailure, loginHref } from "@/app/request-actor";
import { listMyCards } from "@/features/cards/application/cards";
import { formatCardDate } from "@/features/cards/domain/card-date";
import { STASH_PATH, STASH_TEXTS } from "@/features/cards/domain/stash-texts";
import { getCardsDeps } from "@/features/cards/infrastructure/cards-deps";

import { StashView, type StashCardView } from "./stash-view";
import styles from "./stash.module.css";

// Private page: rendered on every request, never cached by a shared cache.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: STASH_TEXTS.pageTitle, robots: { index: false } };

// Skrytka (E6-4): karty legendarne zalogowanej osoby. Gość idzie na logowanie i wraca tutaj.
// Karty czyta ten sam przypadek użycia co `GET /api/me/cards`; strona nigdy nie wybiera, czyje
// karty pokazać (aktor pochodzi z sesji). Błąd odczytu kończy się stroną błędu obok (`error.tsx`).
export default async function StashPage() {
  const actor = await getRequestActor();

  if (actor === null) {
    redirect(loginHref(STASH_PATH));
  }

  let result;

  try {
    result = await listMyCards(actor, getCardsDeps());
  } catch (error) {
    logReadFailure("Stash read", error);
    // Handled by error.tsx next to this page: a server error with a Polish message.
    throw new Error("Stash read failed");
  }

  if (result.status !== "ok") {
    redirect(loginHref(STASH_PATH));
  }

  const cards: StashCardView[] = result.value.cards.map((card) => ({
    id: card.id,
    eventName: card.eventName,
    collectionTitle: card.collectionTitle,
    placeName: card.placeName,
    category: card.category,
    dateLabel: formatCardDate(card.grantedAt),
    opened: card.openedAt !== null,
    placeId: card.placeId,
    cover: card.cover,
  }));

  return (
    <div className={`content-width ${styles.page}`}>
      <header className={styles.header}>
        <h1>{STASH_TEXTS.heading}</h1>
      </header>
      <StashView cards={cards} truncated={result.value.truncated} />
    </div>
  );
}
