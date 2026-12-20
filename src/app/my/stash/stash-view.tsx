"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { LegendaryCardReveal } from "@/design-system/components/legendary-card-reveal";
import { LegendaryEmblem } from "@/design-system/components/legendary-emblems";
import {
  MY_CARDS_PATH,
  STASH_TEXTS,
  cardMovedToCollection,
  sealedListHeading,
  stashSceneLabel,
} from "@/features/cards/domain/stash-texts";
import { cardContent, type CardView } from "@/features/cards/ui/card-view";

import styles from "./stash.module.css";

// Karta w skrytce: ten sam widok co w „Moich kolekcjach” i na stronie kolekcji (`CardView`), z
// adresem kolekcji, do której karta trafi po odsłonięciu (`null`: kolekcja nie jest publiczna).
export type StashCardView = CardView & Readonly<{ collectionSlug: string | null }>;
export { cardContent };

/** Zapisuje odsłonięcie karty; `true`, gdy serwer je przyjął, `false` przy odmowie albo błędzie sieci. */
export async function postOpen(id: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await fetcher(`/api/me/cards/${id}/open`, { method: "POST" });

    return response.ok;
  } catch {
    return false;
  }
}

/** Klucz sceny: zmiana po nieudanym zapisie ustawia kartę z powrotem pod zasłoną. */
export function sceneKey(id: string, failures: number): string {
  return `${id}:${failures}`;
}

/** Po błędzie zapisu fokus wraca na scenę tylko, gdy odkrywca nadal ogląda tę samą kartę. */
export function shouldRefocusAfterFailure(activeId: string | null, failedId: string): boolean {
  return activeId === failedId;
}

/** Pierwsza karta jeszcze zakryta, z pominięciem wskazanej; `null`, gdy nie ma żadnej. */
export function nextSealed(
  cards: readonly StashCardView[],
  opened: ReadonlySet<string>,
  exceptId: string,
): StashCardView | null {
  return cards.find((card) => card.id !== exceptId && !opened.has(card.id)) ?? null;
}

/** Karty, które dalej czekają: odsłonięta w tej wizycie znika z listy, ale zostaje na scenie. */
export function waitingCards(
  cards: readonly StashCardView[],
  opened: ReadonlySet<string>,
): readonly StashCardView[] {
  return cards.filter((card) => !opened.has(card.id));
}

/**
 * Zdanie w regionie `role="status"`: po nieudanym zapisie karta czeka dalej, po odsłonięciu scena
 * mówi, dokąd karta trafiła (T-16); poza tym region jest pusty.
 */
export function stashStatusMessage(
  active: StashCardView,
  opened: ReadonlySet<string>,
  saveFailed: boolean,
): string {
  if (saveFailed) {
    return STASH_TEXTS.openFailed;
  }

  return opened.has(active.id) ? cardMovedToCollection(active.collectionTitle) : "";
}

/** Dokąd prowadzi „Zobacz w kolekcji”: do kart na stronie kolekcji albo do „Moich kolekcji”. */
export function collectionLinkOf(card: StashCardView): { href: string; label: string } {
  return card.collectionSlug === null
    ? { href: MY_CARDS_PATH, label: STASH_TEXTS.myCollectionsAction }
    : {
        href: `/collections/${card.collectionSlug}#twoje-karty`,
        label: STASH_TEXTS.collectionAction,
      };
}

// Skrytka odkrywcy to poczekalnia (E6-4, Q2): scena odsłonięcia jednej karty i pod nią lista kart,
// które jeszcze czekają; serwer przysyła tylko zakryte. Na starcie scena pokazuje kartę wskazaną
// w adresie (`?karta=`, gdy jest wśród zakrytych), inaczej pierwszą. Odsłonięcie karty
// (`onReveal`) wysyła `POST /api/me/cards/{id}/open`; scena nie czeka na odpowiedź i mówi, dokąd
// karta trafiła. Odsłonięta karta zostaje na scenie, ale znika z listy. Gdy zapis się nie uda,
// scena mówi o tym jednym zdaniem, a karta wraca pod zasłonę i na listę.
export function StashView({
  cards,
  truncated,
  hasOpenedCards,
  startCardId = null,
}: Readonly<{
  cards: readonly StashCardView[];
  truncated: boolean;
  /** Konto ma odsłonięte karty (wariant pustej skrytki z drogą do „Moich kolekcji”). */
  hasOpenedCards: boolean;
  startCardId?: string | null;
}>) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const [activeId, setActiveId] = useState<string | null>(
    () => (cards.find((card) => card.id === startCardId) ?? cards[0])?.id ?? null,
  );
  const [saveFailed, setSaveFailed] = useState(false);
  const [failures, setFailures] = useState(0);
  const sceneRef = useRef<HTMLDivElement>(null);
  const activeIdRef = useRef(activeId);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  const active = cards.find((card) => card.id === activeId) ?? null;

  function select(id: string) {
    setActiveId(id);
    setSaveFailed(false);
    // Fokus na scenie nowo wybranej karty: czytnik ekranu czyta jej nazwę, klawiatura jest przy karcie.
    queueMicrotask(() => {
      sceneRef.current?.focus();
      sceneRef.current?.scrollIntoView({ block: "start" });
    });
  }

  async function markOpened(id: string) {
    setOpened((current) => new Set(current).add(id));
    setSaveFailed(false);

    if (await postOpen(id)) return;

    // Odsłonięta na scenie, ale nie zapisana: lista znowu pokaże ją jako czekającą, a scena
    // wraca do stanu zgodnego z komunikatem (karta pod zasłoną).
    setSaveFailed(true);
    setFailures((count) => count + 1);
    setOpened((current) => {
      const next = new Set(current);

      next.delete(id);

      return next;
    });
    queueMicrotask(() => {
      if (shouldRefocusAfterFailure(activeIdRef.current, id)) sceneRef.current?.focus();
    });
  }

  if (active === null) {
    return hasOpenedCards ? (
      <section className={styles.empty} aria-labelledby="stash-empty">
        <h2 id="stash-empty">{STASH_TEXTS.emptyOpenedHeading}</h2>
        <p>{STASH_TEXTS.emptyOpenedBody}</p>
        <Link className="button button--primary" href={MY_CARDS_PATH}>
          {STASH_TEXTS.emptyOpenedAction}
        </Link>
      </section>
    ) : (
      <section className={styles.empty} aria-labelledby="stash-empty">
        <h2 id="stash-empty">{STASH_TEXTS.emptyHeading}</h2>
        <p>{STASH_TEXTS.emptyBody}</p>
        <Link className="button button--primary" href="/search">
          {STASH_TEXTS.emptyAction}
        </Link>
      </section>
    );
  }

  const upcoming = nextSealed(cards, opened, active.id);
  const waiting = waitingCards(cards, opened);
  const collectionLink = collectionLinkOf(active);

  return (
    <>
      <div
        ref={sceneRef}
        className={styles.scene}
        role="group"
        aria-label={stashSceneLabel(active.eventName)}
        tabIndex={-1}
      >
        <LegendaryCardReveal
          key={sceneKey(active.id, failures)}
          kicker={null}
          card={cardContent(active)}
          initialState="sealed"
          onReveal={() => {
            void markOpened(active.id);
          }}
          actions={
            <>
              <Link className="button button--primary" href={collectionLink.href}>
                {collectionLink.label}
              </Link>
              {active.placeId === null ? null : (
                <Link className="button button--outline" href={`/places/${active.placeId}`}>
                  {STASH_TEXTS.placeAction}
                </Link>
              )}
              {upcoming === null ? null : (
                <button
                  type="button"
                  className="button button--outline"
                  onClick={() => select(upcoming.id)}
                >
                  {STASH_TEXTS.nextAction}
                </button>
              )}
            </>
          }
        />
      </div>
      {/* Region stoi w drzewie od początku (pusty), żeby czytnik ogłosił tekst wpisany później: po
          odsłonięciu mówi, dokąd karta trafiła, po nieudanym zapisie — że karta czeka dalej. */}
      <p className={styles.failed} role="status">
        {stashStatusMessage(active, opened, saveFailed)}
      </p>

      {waiting.length === 0 ? null : (
        <section aria-labelledby="stash-list">
          <h2 id="stash-list">{sealedListHeading(waiting.length)}</h2>
          <ul className={styles.list}>
            {waiting.map((card) => (
              <li key={card.id}>
                <button
                  type="button"
                  className={styles.item}
                  aria-current={card.id === active.id ? "true" : undefined}
                  onClick={() => select(card.id)}
                >
                  <span className={`theme-dark ${styles.itemEmblem}`} aria-hidden="true">
                    <LegendaryEmblem category={card.category} />
                  </span>
                  <span className={styles.itemText}>
                    <span className={styles.itemName}>{card.eventName}</span>
                    <span className={styles.itemPlace}>{card.placeName}</span>
                    <span className={`${styles.itemStatus} ${styles.itemSealed}`}>
                      {STASH_TEXTS.statusSealed}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {truncated ? <p className={styles.note}>{STASH_TEXTS.truncated}</p> : null}
        </section>
      )}
    </>
  );
}
