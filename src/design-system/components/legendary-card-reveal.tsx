"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";

import { Logo } from "./logo";
import {
  LegendaryCard,
  legendaryCategoryLabel,
  legendaryKindGroupLabel,
  type LegendaryCardContent,
} from "./legendary-card";
import { LegendaryEmblem } from "./legendary-emblems";
import styles from "./legendary-card-reveal.module.css";

// Scena odsłonięcia karty legendarnej (E6-4a): zasłona zakrywa kartę, odsłania ją kliknięcie,
// dotknięcie, Enter albo Spacja (natywny przycisk), a przesunięcie w górę jest tylko dodatkiem.
// Komponent prezentacyjny: stan zakryta → odsłonięta, gest i fokus to stan interfejsu; dane
// i `POST …/open` dostarcza ekran przez propsy i `onReveal`. Scena jest zawsze nocna.
//
// Kolejność zdarzeń (DT-E6-4a-2a): akcja od razu, synchronicznie, ustawia stan „odsłonięta”,
// wywołuje `onReveal`, przenosi fokus na kartę i wpisuje komunikat do regionu `aria-live`. Nic
// z tego nie czeka na `animationend`; animacja jest warstwą nad stanem końcowym, a Escape albo
// ponowne kliknięcie karty w trakcie animacji przechodzi od razu do stanu końcowego.
export const SWIPE_UP_PX = 110;
// Wartość tokenu motion.duration.reveal (test pilnuje zgodności z tokens.css).
export const REVEAL_DURATION_MS = 1200;
// Zapas dłuższy od animacji: zdejmuje klasę animacji dopiero po `animationend`, a gdy ten nie
// nadejdzie (np. karta poza ekranem), tuż po czasie animacji.
const REVEAL_FALLBACK_MS = REVEAL_DURATION_MS + 100;

/** Gest „w górę”: palec lub mysz przesunięte o co najmniej próg ku górze ekranu. */
export function isSwipeUp(startY: number, endY: number): boolean {
  return startY - endY >= SWIPE_UP_PX;
}

export function LegendaryCardReveal({
  card,
  initialState = "sealed",
  onReveal,
  actions,
  motion = "auto",
  kicker = "Skrytka",
  statusText,
  resetToken = 0,
}: Readonly<{
  card: LegendaryCardContent;
  /** Zmiana wartości zakrywa kartę z powrotem (np. po nieudanym zapisie), bez ponownego montowania sceny: region `aria-live` zostaje tym samym elementem. */
  resetToken?: number;
  /** Widoczne zdanie nad przyciskami, ogłaszane zamiast ukrytego „Odsłonięto kartę…” (pusty tekst: region stoi pusty). */
  statusText?: string;
  /** Mały napis nad nagłówkiem; `null` go pomija (ekran, który sam jest „Skrytką”, nie powtarza nazwy). */
  kicker?: string | null;
  initialState?: "sealed" | "revealed";
  onReveal?: () => void;
  /** Przyciski pod kartą po odsłonięciu; składa je ekran. */
  actions?: ReactNode;
  /** `reduce` pokazuje stan końcowy bez ruchu (historie, testy); `auto` idzie za przeglądarką. */
  motion?: "auto" | "reduce";
}>) {
  const [revealed, setRevealed] = useState(initialState === "revealed");
  const [playing, setPlaying] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const headingId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const focusPending = useRef(false);
  const swipeStart = useRef<number | null>(null);
  const swipeLast = useRef(0);

  // Fokus na karcie po odsłonięciu z akcji (nie przy starcie w stanie odsłoniętym).
  useEffect(() => {
    if (revealed && focusPending.current) {
      focusPending.current = false;
      cardRef.current?.focus();
    }
  }, [revealed]);

  // Powrót pod zasłonę na żądanie ekranu (zmiana `resetToken`); pierwszy przebieg niczego nie zmienia.
  const lastReset = useRef(resetToken);
  useEffect(() => {
    if (lastReset.current === resetToken) return;
    lastReset.current = resetToken;
    focusPending.current = false;
    setRevealed(false);
    setPlaying(false);
    setAnnouncement("");
  }, [resetToken]);

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => setPlaying(false), REVEAL_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [playing]);

  function reveal() {
    if (revealed) return;
    focusPending.current = true;
    setRevealed(true);
    setPlaying(true);
    setAnnouncement(`Odsłonięto kartę: ${card.eventName}, ${card.placeName}, ${card.dateLabel}`);
    onReveal?.();
  }

  function onPointerDown(event: PointerEvent<HTMLButtonElement>) {
    swipeStart.current = event.clientY;
    swipeLast.current = event.clientY;
    // Mysz puszczona poza zasłoną dalej kończy gest (dotyk ma niejawne przechwycenie).
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function onPointerMove(event: PointerEvent<HTMLButtonElement>) {
    if (swipeStart.current !== null) swipeLast.current = event.clientY;
  }

  // Uchwyt w środku zasłony ma `touch-action: none` (gest w górę dostaje pointermove bez
  // pointercancel); reszta zasłony ma `pan-y` i przewija stronę. Pointercancel kończy gest
  // ostatnim znanym położeniem (np. przy przerwaniu przez system).
  function finishSwipe(endY: number) {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (start !== null && isSwipeUp(start, endY)) reveal();
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape" && playing) setPlaying(false);
  }

  const category = card.category ?? "krajozbior";
  const heading = revealed ? card.placeName : `${card.eventName}: Twoja karta czeka`;

  return (
    <section
      className={`theme-dark ${styles.scene}`}
      data-motion={motion === "reduce" ? "reduce" : undefined}
      data-state={revealed ? "revealed" : "sealed"}
      data-playing={playing ? "true" : undefined}
      aria-labelledby={headingId}
      onKeyDown={onKeyDown}
    >
      {kicker === null ? null : <p className={styles.kicker}>{kicker}</p>}
      <h2 id={headingId} className={styles.heading}>
        {heading}
      </h2>

      <div className={styles.stage}>
        <div
          ref={cardRef}
          className={styles.cardSlot}
          role="group"
          aria-label={`${legendaryKindGroupLabel(card.kind)}: ${card.eventName}`}
          tabIndex={-1}
          inert={!revealed}
          onClick={() => {
            if (playing) setPlaying(false);
          }}
        >
          <LegendaryCard {...card} playing={playing} />
        </div>
        {!revealed || playing ? (
          <button
            type="button"
            className={styles.veil}
            aria-hidden={revealed ? "true" : undefined}
            tabIndex={revealed ? -1 : undefined}
            disabled={revealed}
            onClick={reveal}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(event) => finishSwipe(event.clientY)}
            onPointerCancel={() => finishSwipe(swipeLast.current)}
            onAnimationEnd={(event) => {
              if (event.target === event.currentTarget) setPlaying(false);
            }}
          >
            <span className={styles.veilEmblem} aria-hidden="true">
              {card.kind === "welcome" ? (
                <Logo variant="mark" className={styles.veilBrandMark} />
              ) : (
                <LegendaryEmblem category={card.category ?? "krajozbior"} />
              )}
            </span>
            {/* Nazwa dostępna wynika z treści (WCAG 2.5.3): widoczne napisy po spacji, na końcu
                ukryty wizualnie dopisek z nazwą wydarzenia w nawiasie. Spacje są pomijane w układzie
                flex. Dopisek jest position: absolute, więc przeglądarka dokłada przed nim spację:
                nazwa to „Odsłoń {kategoria} Krajozbiór ({wydarzenie})”. Dla kategorii „krajozbior”
                (także karta powitalna) nazwy kategorii nie ma: to to samo słowo co znak na dole,
                więc nazwa to „Odsłoń Krajozbiór ({wydarzenie})”. */}
            <span>Odsłoń</span>{" "}
            {category === "krajozbior" ? null : (
              <>
                <span className={styles.veilCategory}>{legendaryCategoryLabel(category)}</span>{" "}
              </>
            )}
            <span className={styles.veilMark}>Krajozbiór</span>
            <span className={styles.visuallyHidden}>{`(${card.eventName})`}</span>
          </button>
        ) : null}
      </div>

      {revealed ? null : (
        <p className={styles.hint}>
          <span className={styles.hintArrow} aria-hidden="true">
            ↑
          </span>{" "}
          Dotknij karty albo przesuń ją w górę
        </p>
      )}

      {/* Jeden region ogłoszeń, stały w drzewie od początku. Bez `statusText` jest ukryty i mówi
          własne „Odsłonięto kartę…”; z `statusText` ekran dostarcza jedyne, widoczne zdanie nad
          przyciskami, a komponent nie dokłada drugiego ogłoszenia. */}
      <div
        className={statusText === undefined ? styles.live : styles.status}
        aria-live="polite"
        aria-atomic="true"
      >
        {statusText === undefined ? announcement : statusText}
      </div>

      {revealed && actions ? <div className={styles.actions}>{actions}</div> : null}
    </section>
  );
}
