import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getRequestActor, logReadFailure, loginHref } from "@/app/request-actor";
import { countMyCards, listMySealedCards } from "@/features/cards/application/cards";
import { STASH_PATH, STASH_TEXTS } from "@/features/cards/domain/stash-texts";
import { getCardsDeps } from "@/features/cards/infrastructure/cards-deps";
import { isUuid } from "@/features/catalog/domain/uuid";
import { toCardView } from "@/features/cards/ui/card-view";

import { StashView, type StashCardView } from "./stash-view";
import styles from "./stash.module.css";

// Private page: rendered on every request, never cached by a shared cache.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: STASH_TEXTS.pageTitle, robots: { index: false } };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// Skrytka (E6-4) to poczekalnia (Q2): karty legendarne zalogowanej osoby, które jeszcze czekają na
// odsłonięcie. Odsłonięte są w „Moich kolekcjach” i na stronie kolekcji. Gość idzie na logowanie i
// wraca tutaj. Filtr zakrytych stoi w odczycie z bazy; strona nigdy nie wybiera, czyje karty
// pokazać (aktor pochodzi z sesji). `?karta=` wskazuje kartę startową, gdy jest wśród zakrytych.
// Błąd odczytu kończy się stroną błędu obok (`error.tsx`).
export default async function StashPage({ searchParams }: { searchParams?: SearchParams }) {
  const actor = await getRequestActor();

  if (actor === null) {
    redirect(loginHref(STASH_PATH));
  }

  let result;

  try {
    result = await listMySealedCards(actor, getCardsDeps());
  } catch (error) {
    logReadFailure("Stash read", error);
    // Handled by error.tsx next to this page: a server error with a Polish message.
    throw new Error("Stash read failed");
  }

  if (result.status !== "ok") {
    redirect(loginHref(STASH_PATH));
  }

  const cards: StashCardView[] = result.value.cards.map((card) => ({
    ...toCardView(card),
    collectionSlug: card.collectionSlug,
  }));
  // Pusta skrytka ma dwa warianty: konto ma odsłonięte karty (droga do „Moich kolekcji”) albo nie
  // ma żadnej. Liczbę czytamy tylko wtedy; błąd odczytu zostawia „Skrytka jest pusta”.
  let hasOpenedCards = false;

  if (cards.length === 0) {
    try {
      const counted = await countMyCards(actor, getCardsDeps());

      hasOpenedCards = counted.status === "ok" && counted.value.total > 0;
    } catch (error) {
      logReadFailure("Stash count read", error);
    }
  }

  const wanted = (await searchParams)?.karta;
  const startCardId = typeof wanted === "string" && isUuid(wanted) ? wanted : null;

  return (
    <div className={`content-width ${styles.page}`}>
      <header className={styles.header}>
        <h1>{STASH_TEXTS.heading}</h1>
      </header>
      <StashView
        cards={cards}
        truncated={result.value.truncated}
        hasOpenedCards={hasOpenedCards}
        startCardId={startCardId}
      />
    </div>
  );
}
