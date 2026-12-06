"use client";

import Link from "next/link";
import { useRef, useState } from "react";

import { LegendaryCardReveal } from "@/design-system/components/legendary-card-reveal";
import type { LegendaryCardContent } from "@/design-system/components/legendary-card";
import type { PlaceCover } from "@/features/catalog/application/catalog-types";
import { cardPhotoSources } from "@/features/cards/domain/card-photo";
import { STASH_TEXTS, stashSceneLabel } from "@/features/cards/domain/stash-texts";
import type { CardCategory } from "@/features/events/domain/card-category";
import { PhotoCreditText } from "@/features/photos/ui/photo-credit";

import styles from "./stash.module.css";

// Karta w skrytce w postaci do wysłania z serwera do przeglądarki: same teksty i liczby (data
// już sformatowana w czasie polskim), bez identyfikatora osoby.
export type StashCardView = Readonly<{
  id: string;
  eventName: string;
  collectionTitle: string;
  placeName: string;
  category: CardCategory;
  dateLabel: string;
  opened: boolean;
  /** Miejsce publiczne, do którego wolno prowadzić; inaczej `null`. */
  placeId: string | null;
  cover: PlaceCover | null;
}>;

export function cardContent(card: StashCardView): LegendaryCardContent {
  const base = {
    eventName: card.eventName,
    collectionTitle: card.collectionTitle,
    placeName: card.placeName,
    dateLabel: card.dateLabel,
    category: card.category,
  };

  return card.cover === null
    ? base
    : {
        ...base,
        photo: cardPhotoSources(card.cover),
        photoCredit: <PhotoCreditText photo={card.cover} />,
      };
}

/** Pierwsza karta jeszcze zakryta, z pominięciem wskazanej; `null`, gdy nie ma żadnej. */
export function nextSealed(
  cards: readonly StashCardView[],
  opened: ReadonlySet<string>,
  exceptId: string,
): StashCardView | null {
  return cards.find((card) => card.id !== exceptId && !opened.has(card.id)) ?? null;
}

// Skrytka odkrywcy (E6-4): scena odsłonięcia jednej karty i pod nią lista wszystkich. Na starcie
// scena pokazuje pierwszą kartę do odsłonięcia (albo najnowszą, gdy wszystkie są odsłonięte).
// Odsłonięcie karty (`onReveal`) wysyła `POST /api/me/cards/{id}/open`; scena nie czeka na
// odpowiedź, a gdy zapis się nie uda, mówi o tym jednym zdaniem (karta zostaje do odsłonięcia).
export function StashView({
  cards,
  truncated,
}: Readonly<{ cards: readonly StashCardView[]; truncated: boolean }>) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(
    () => new Set(cards.filter((card) => card.opened).map((card) => card.id)),
  );
  const [activeId, setActiveId] = useState<string | null>(
    () => (cards.find((card) => !card.opened) ?? cards[0])?.id ?? null,
  );
  const [saveFailed, setSaveFailed] = useState(false);
  const sceneRef = useRef<HTMLDivElement>(null);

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

    // Odsłonięta na scenie, ale nie zapisana: lista znowu pokaże ją jako czekającą.
    const failed = () => {
      setSaveFailed(true);
      setOpened((current) => {
        const next = new Set(current);

        next.delete(id);

        return next;
      });
    };

    try {
      const response = await fetch(`/api/me/cards/${id}/open`, { method: "POST" });

      if (!response.ok) {
        failed();
      }
    } catch {
      failed();
    }
  }

  if (active === null) {
    return (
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
          key={active.id}
          card={cardContent(active)}
          initialState={opened.has(active.id) ? "revealed" : "sealed"}
          onReveal={() => {
            void markOpened(active.id);
          }}
          actions={
            <>
              {active.placeId === null ? null : (
                <Link className="button button--outline" href={`/places/${active.placeId}`}>
                  {STASH_TEXTS.placeAction}
                </Link>
              )}
              {upcoming === null ? null : (
                <button
                  type="button"
                  className="button button--primary"
                  onClick={() => select(upcoming.id)}
                >
                  {STASH_TEXTS.nextAction}
                </button>
              )}
            </>
          }
        />
      </div>
      {saveFailed ? (
        <p className={styles.failed} role="status">
          {STASH_TEXTS.openFailed}
        </p>
      ) : null}

      <section aria-labelledby="stash-list">
        <h2 id="stash-list">{`${STASH_TEXTS.listHeading} (${cards.length})`}</h2>
        <ul className={styles.list}>
          {cards.map((card) => (
            <li key={card.id}>
              <button
                type="button"
                className={styles.item}
                aria-current={card.id === active.id ? "true" : undefined}
                onClick={() => select(card.id)}
              >
                <span className={styles.itemName}>{card.eventName}</span>
                <span className={styles.itemPlace}>{card.placeName}</span>
                {opened.has(card.id) ? (
                  <span className={styles.itemStatus}>{card.dateLabel}</span>
                ) : (
                  <span className={`${styles.itemStatus} ${styles.itemSealed}`}>
                    {STASH_TEXTS.statusSealed}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
        {truncated ? <p className={styles.note}>{STASH_TEXTS.truncated}</p> : null}
      </section>
    </>
  );
}
