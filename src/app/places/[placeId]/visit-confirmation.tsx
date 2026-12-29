"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";

import { SaveCollectionButton } from "@/app/collections/[slug]/save-collection-button";
import { freshCardFlag } from "@/app/event-notice/fresh-card-flag";
import { useHydrated } from "@/app/use-hydrated";
import { CollectionProgress } from "@/design-system/components/collection-progress";
import { VisitMark } from "@/design-system/components/visit-mark";
import { nextGoalParts, visitRecordedText } from "@/features/album/domain/next-place";
import { progressCounts, type Progress } from "@/features/album/domain/progress";
import { STASH_PATH, STASH_TEXTS } from "@/features/cards/domain/stash-texts";
import { closedBadge } from "@/features/catalog/domain/place-availability";
import {
  EVENT_NO_CARD_LINK_LABEL,
  eventNoCardLine,
  type NoCardEvent,
} from "@/features/events/domain/event-notice";
import {
  geolocationProblemMessage,
  visitCardLines,
  visitOutcomeMessage,
  type CardWithheldReason,
  type GeolocationProblem,
} from "@/features/visits/domain/visit-outcome";
import { visitedBadgeText } from "@/features/visits/domain/past-visit-form";

import { PastVisit } from "./past-visit";
import { PLACE_CHECK_PARAM, placeHref } from "./place-context";
import { PinnedAction } from "./pinned-action";
import { revealResult } from "./reveal-result";
import styles from "./visit-confirmation.module.css";
import { visitRefreshing } from "./stale-collections";
import { newClientVisitId } from "./visit-id";
import { WantToSeeButton } from "./want-to-see-button";

// initialWanted is null when the list could not be read: only its button is hidden.
// past is the text of the explorer's visit from the past ("Z przeszłości · marzec 2019"), or null.
// radiusM is the public radius of the place: the message "za daleko" says how close to come.
// visited: the page already knows about a visit on site (after a reload or the refresh that follows
// a saved visit); the component then keeps showing the message and "co dalej" it started with.
// summary: the explorer's progress in the collections of the place, with the next place of each
// (read by the server after the visit). showPastMark is false when the mark stands above the photo.
type Props = {
  placeId: string;
  initialWanted: boolean | null;
  past?: string | null;
  radiusM?: number;
  visited?: boolean;
  placeName?: string;
  summary?: readonly AfterVisit[];
  showPastMark?: boolean;
  /** Strona otwarta ze Startu: od razu sprawdź położenie (bez drugiego dotknięcia). */
  checkNow?: boolean;
  /** Last day of the closure when the place is closed today: said beside the button. */
  closedUntil?: string | null;
  /**
   * A running event whose card this place does not give and the explorer does not hold (PW-1,
   * R11): a visit that gave no card says so and where the card is given.
   */
  noCardEvent?: NoCardEvent | null;
  /** The collection the page was opened from (one of this place), kept in the way back. */
  collectionSlug?: string;
};

export type AfterVisit = Readonly<{
  slug: string;
  title: string;
  visited: number;
  total: number;
  next: Readonly<{
    id: string;
    name: string;
    km: number | null;
    closedUntil: string | null;
  }> | null;
  /** Set for a collection that is not saved yet: its id, for the button that saves it. */
  saveId?: string;
}>;

type Reading = { latitude: number; longitude: number; accuracy: number };
type Attempt = { clientVisitId: string; reading: Reading };

type Collection = { slug: string; title: string; progress: Progress };

type State =
  | { kind: "idle" }
  | { kind: "locating" }
  | { kind: "sending" }
  // cardLines: what is said about the cards of this visit (E6-3b), one line each; none by default.
  // stashLink: this visit gave a new card, so the message leads to the stash (E6-4, audit W5).
  | {
      kind: "recorded";
      collections: Collection[];
      cardLines?: readonly string[];
      stashLink?: boolean;
    }
  | { kind: "out_of_range"; distanceM: number }
  | { kind: "inaccurate"; accuracyM: number }
  | { kind: "problem"; problem: GeolocationProblem }
  | { kind: "failed"; message: string; canRetry: boolean };

// States whose message is scrolled into view (a result the person has to see).
const SCROLLED_KINDS: ReadonlySet<State["kind"]> = new Set([
  "out_of_range",
  "inaccurate",
  "problem",
  "failed",
]);

const FAILURES: Record<number, string> = {
  400: "Nie udało się odczytać lokalizacji. Spróbuj ponownie.",
  401: "Zaloguj się, żeby potwierdzić wizytę.",
  404: "To miejsce nie jest już dostępne.",
  429: "Za dużo prób. Spróbuj za chwilę.",
};

function problemOf(error: GeolocationPositionError): GeolocationProblem {
  // 1 = PERMISSION_DENIED, 3 = TIMEOUT; anything else: no position available.
  return error.code === 1 ? "denied" : error.code === 3 ? "timeout" : "unavailable";
}

function readPosition(): Promise<Reading> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) =>
        resolve({
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracy: coords.accuracy,
        }),
      reject,
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  });
}

// The button with the focus disappears after a saved visit; the focus moves to
// the success message, so that a screen reader reads it and the keyboard user
// does not fall back to the top of the page (docs/design/accessibility.md).
function feedbackText(state: State, radiusM: number | undefined): string {
  switch (state.kind) {
    case "locating":
      return "Ustalamy Twoje położenie…";
    case "sending":
      return "Sprawdzamy odległość od miejsca…";
    case "out_of_range":
      return visitOutcomeMessage({ result: "out_of_range", distanceM: state.distanceM }, radiusM);
    case "inaccurate":
      return visitOutcomeMessage({ result: "inaccurate", accuracyM: state.accuracyM });
    case "problem":
      return geolocationProblemMessage(state.problem);
    case "failed":
      return state.message;
    default:
      return "";
  }
}

// „Co dalej” po wizycie: postęp w każdej kolekcji miejsca i najbliższe nieodwiedzone miejsce;
// przy komplecie zdanie o ukończeniu (to samo po wizycie na miejscu i z przeszłości).
const WHAT_NEXT_ID = "co-dalej";
const MESSAGE_ID = "wizyta-zapisana";
const CARD_LINES_ID = "wizyta-karty";

// Stały ref (funkcja modułu): komunikat bierze fokus raz, gdy się pojawia. Nowa funkcja w każdym
// renderze kazałaby Reactowi odpiąć i podpiąć ref, więc fokus wracałby na komunikat po każdym
// odświeżeniu strony i kliknięciu „Chcę zobaczyć”.
function focusOnMount(element: HTMLElement | null) {
  element?.focus({ preventScroll: true });
}

/** A collection offered for saving after a visit: kept while the component stays on the page. */
type Offer = Readonly<{ slug: string; saveId: string }>;

function whatNext(items: readonly AfterVisit[], offer: Offer | null) {
  if (items.length === 0) {
    return null;
  }

  // Osobna sekcja pod przyciskami wizyty: wiersz na kolekcję (nazwa, pasek postępu z licznikiem,
  // w osobnej linii kolejny cel), żeby nie zlewał się z opisem miejsca. Kolekcja jeszcze
  // niezapisana nie jest „Twoja”, więc stoi bez tego nagłówka; sekcję nazywa jej tytuł.
  const unsaved = items.find((item) => item.saveId !== undefined);
  const name =
    unsaved === undefined
      ? { "aria-labelledby": "co-dalej-naglowek" }
      : { "aria-label": unsaved.title };

  return (
    <section className={styles.whatNext} {...name}>
      {unsaved === undefined ? (
        <h3 id="co-dalej-naglowek" className={styles.whatNextTitle}>
          Twoje kolekcje z tym miejscem
        </h3>
      ) : null}
      <ul
        className={styles.progress}
        // Nazwę z tytułem kolekcji niesie sama sekcja: czytnik ekranu nie powtarza jej przy liście.
        aria-labelledby={unsaved === undefined ? "co-dalej-naglowek" : undefined}
        id={WHAT_NEXT_ID}
      >
        {items.map((item) => {
          const saveId = item.saveId ?? (offer?.slug === item.slug ? offer.saveId : undefined);
          const goal =
            item.next === null ? null : nextGoalParts(item.next.km, item.next.closedUntil);

          return (
            <li key={item.slug} className={styles.progressItem}>
              <Link className={styles.progressName} href={`/collections/${item.slug}`}>
                {item.title}
              </Link>
              <CollectionProgress
                visited={item.visited}
                total={item.total}
                discovered
                label={`Postęp w kolekcji ${item.title}`}
              />
              {item.next === null || goal === null ? null : (
                <p className={styles.nextGoal}>
                  {goal.lead}{" "}
                  <Link href={placeHref(item.next.id, item.slug)}>{item.next.name}</Link>
                  {goal.trail}
                </p>
              )}
              {saveId === undefined ? null : (
                <SaveCollectionButton
                  collectionId={saveId}
                  // Bez `saveId` z serwera kolekcja jest już zapisana (przycisk zamontowany
                  // od nowa, np. po potwierdzeniu wizyty, nie proponuje zapisu drugi raz).
                  initialSaved={item.saveId === undefined}
                  placesHref={`/collections/${item.slug}#miejsca`}
                />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// "Potwierdzam wizytę" of an explorer (E2-S2, E2-S3). The browser gives the
// reading; the server (the database) alone decides about distance and accuracy.
// The reading lives only in memory of this component for the one request: it is
// never stored, logged or shown. A retry after a lost answer (network error,
// server error) sends the same client visit id and the same body, so the
// server records one visit at most; a fresh check ("Sprawdź ponownie") reads
// the position again and uses a new id.
export function VisitConfirmation({
  placeId,
  initialWanted,
  past = null,
  radiusM,
  visited = false,
  placeName,
  summary = [],
  showPastMark = true,
  checkNow = false,
  closedUntil = null,
  noCardEvent = null,
  collectionSlug,
}: Props) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [state, setState] = useState<State>({ kind: "idle" });
  const [seenPast, setSeenPast] = useState(past);
  // The state of "Chcę zobaczyć" changed in this session: the page still has the old one until it
  // is read again, so the button (and its message) must not vanish and come back after the visit.
  const [wantedNow, setWantedNow] = useState<boolean | null>(initialWanted);
  const [wantedEver, setWantedEver] = useState(initialWanted === true);
  const onWantedChange = (wanted: boolean) => {
    setWantedNow(wanted);
    setWantedEver((ever) => ever || wanted);
  };
  const attempt = useRef<Attempt | null>(null);
  const feedback = useRef<HTMLParagraphElement | null>(null);
  const hydrated = useHydrated();
  // Wynik wizyty wjechał już w okno (raz): późniejsze odświeżenie strony nie przesuwa jej znowu.
  const revealed = useRef(false);
  const pastRevealed = useRef(false);
  // Wizyta z przeszłości zapisana w tej sesji: tylko wtedy strona przewija się do „Co dalej”.
  const [pastSaved, setPastSaved] = useState(false);
  // The form of a visit from the past is open: only one main (orange) button at a time.
  const [pastFormOpen, setPastFormOpen] = useState(false);
  // Po zapisie strona czyta się od nowa i kolekcja nie jest już „do zapisania”; przycisk (z
  // potwierdzeniem i fokusem) zostaje, więc pamiętamy, której kolekcji dotyczył.
  const [offer, setOffer] = useState<Offer | null>(null);
  const offered = summary.find((item) => item.saveId !== undefined);

  if (offered?.saveId !== undefined && offer?.saveId !== offered.saveId) {
    setOffer({ slug: offered.slug, saveId: offered.saveId });
  }

  useLayoutEffect(() => {
    visitRefreshing.set(refreshing);

    return () => visitRefreshing.set(false);
  }, [refreshing]);

  // The flag "this visit gave a card" lives until the page is read again (K5-01): the bar that
  // became the bar of the owner mounts in that very render and keeps the value it saw. It goes off
  // right after, so a page opened by a client navigation (R9) never starts with it. It also goes
  // off when the component leaves the page before the refresh ends.
  const wasRefreshing = useRef(false);

  useEffect(() => {
    if (wasRefreshing.current && !refreshing) {
      freshCardFlag.set(false);
    }

    wasRefreshing.current = refreshing;
  }, [refreshing]);
  useLayoutEffect(() => () => freshCardFlag.set(false), []);

  // A visit from the past saved in the box below makes an old refusal of the location stale
  // ("Nie mamy zgody…", "Sprawdź ponownie"): the screen starts again from the state of the page.
  if (seenPast !== past) {
    setSeenPast(past);

    if (state.kind !== "recorded") {
      setState({ kind: "idle" });
    }
  }

  // On a phone the button sits in the pinned bar and the message in the section, which may be
  // off screen: bring the result into view. The focus stays where it is (the button keeps it).
  useEffect(() => {
    if (!SCROLLED_KINDS.has(state.kind)) {
      return;
    }

    revealResult(feedback.current);
  }, [state.kind]);

  // Po zapisie wizyty (na miejscu albo z przeszłości) wynik i „Co dalej” wjeżdżają w okno; lista
  // dostaje następne miejsce dopiero po odczytaniu strony, więc efekt biegnie też wtedy.
  const summaryKey = summary.map((item) => `${item.slug}:${item.visited}:${item.next?.id}`).join();

  useEffect(() => {
    if (state.kind !== "recorded" || revealed.current) {
      return;
    }

    const list = document.getElementById(WHAT_NEXT_ID);

    // Widoczny ma być komunikat i lista pod nim razem (przy kilku kolekcjach mogą się nie zmieścić:
    // wtedy na górze stoi komunikat). Lista z odpowiedzi wizyty jest od razu; gdy jej nie ma,
    // zakres przewija się raz, gdy strona ją dostarczy.
    revealResult(document.getElementById(MESSAGE_ID), list);
    revealed.current = list !== null;
  }, [state.kind, summaryKey]);

  useEffect(() => {
    if (pastSaved && summaryKey !== "" && !pastRevealed.current) {
      pastRevealed.current = true;
      revealResult(document.getElementById(WHAT_NEXT_ID));
    }
  }, [pastSaved, summaryKey]);

  // „Jestem na miejscu” ze Startu: strona otwiera się z poleceniem sprawdzenia położenia (jedno
  // dotknięcie). Sprawdzenie rusza raz, gdy przycisk jest już żywy; polecenie znika z adresu, więc
  // odświeżenie strony nie pyta o położenie drugi raz. Odmowa, „za daleko” i inne wyniki to te same
  // komunikaty co po dotknięciu „Potwierdzam wizytę”.
  const autoChecked = useRef(false);

  useEffect(() => {
    if (!checkNow || !hydrated || visited || autoChecked.current) {
      return;
    }

    autoChecked.current = true;
    void check();
    // `check` zmienia się w każdym renderze; sprawdzenie ma ruszyć dokładnie raz.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkNow, hydrated, visited]);

  // Bez listy zależności: `router.refresh()` po wizycie wpisuje do adresu to, co pamięta router,
  // więc polecenie wraca i trzeba je usunąć znowu. Stan `history.state` celowo omija router: po
  // `replaceState(null, …)` odświeżenie widzi inne parametry niż strona i przewija ją na górę,
  // a wynik wizyty znika z okna telefonu (e2e/after-visit-result.spec.ts).
  useEffect(() => {
    if (!autoChecked.current) {
      return;
    }

    const url = new URL(window.location.href);

    if (url.searchParams.has(PLACE_CHECK_PARAM)) {
      url.searchParams.delete(PLACE_CHECK_PARAM);
      window.history.replaceState(window.history.state, "", url);
    }
  });

  async function send(current: Attempt) {
    setState({ kind: "sending" });

    try {
      const response = await fetch(`/api/places/${placeId}/visits`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...current.reading, clientVisitId: current.clientVisitId }),
      });

      if (response.status === 200 || response.status === 201) {
        const answer = (await response.json()) as
          | {
              result: "recorded";
              collections: Collection[];
              cards: { id: string; eventName: string }[];
              cardsAlreadyHeld: { eventName: string }[];
              cardsWithheld: CardWithheldReason | null;
            }
          | { result: "out_of_range"; distanceM: number }
          | { result: "inaccurate"; accuracyM: number };

        attempt.current = null;

        if (answer.result === "recorded") {
          // The page is read again (state of the photo, counters of the collection cards, the
          // progress and the next place below); this component stays mounted, so the message
          // and its focus stay too.
          setState({
            kind: "recorded",
            collections: answer.collections,
            cardLines: visitCardLines({
              granted: answer.cards,
              alreadyHeld: answer.cardsAlreadyHeld,
              withheld: answer.cardsWithheld,
            }),
            stashLink: answer.cards.length > 0,
          });
          // Nowa karta: zanim strona się odświeży, pasek wydarzenia nie mówi jeszcze „Masz już
          // kartę…” (jedyną drogą do karty jest wtedy odnośnik w komunikacie, K5-01).
          if (answer.cards.length > 0) {
            freshCardFlag.set(true);
          }

          // Do końca odczytu strony lista „Kolekcje z tym miejscem” jest ukryta (stare liczniki).
          startRefresh(() => router.refresh());
        } else {
          setState(
            answer.result === "out_of_range"
              ? { kind: "out_of_range", distanceM: answer.distanceM }
              : { kind: "inaccurate", accuracyM: answer.accuracyM },
          );
        }

        return;
      }

      const known = FAILURES[response.status];

      if (known !== undefined) {
        attempt.current = null;
      }
      setState({
        kind: "failed",
        message: known ?? "Nie udało się zapisać wizyty. Spróbuj ponownie.",
        canRetry: known === undefined || response.status === 429,
      });
    } catch {
      setState({
        kind: "failed",
        message: "Brak połączenia. Spróbuj ponownie.",
        canRetry: true,
      });
    }
  }

  async function check() {
    attempt.current = null;

    if (!("geolocation" in navigator)) {
      setState({ kind: "problem", problem: "unsupported" });

      return;
    }

    setState({ kind: "locating" });

    let reading: Reading;

    try {
      reading = await readPosition();
    } catch (error) {
      setState({ kind: "problem", problem: problemOf(error as GeolocationPositionError) });

      return;
    }

    try {
      attempt.current = { clientVisitId: newClientVisitId(globalThis.crypto), reading };
    } catch {
      setState({
        kind: "failed",
        message:
          "Ta przeglądarka nie pozwala zapisać wizyty. Otwórz tę stronę w nowszej przeglądarce.",
        canRetry: false,
      });

      return;
    }

    await send(attempt.current);
  }

  // The same id and the same reading as the lost attempt (the answer may have been lost, not the visit).
  const retry = () => (attempt.current === null ? check() : send(attempt.current));

  const busy = state.kind === "locating" || state.kind === "sending";

  if (visited || state.kind === "recorded") {
    // Right after the visit the server has not answered yet: the answer of the visit gives the
    // progress, without the next place; the refreshed page brings both.
    const items: readonly AfterVisit[] =
      summary.length > 0
        ? summary
        : state.kind === "recorded"
          ? state.collections.map((collection) => ({
              slug: collection.slug,
              title: collection.title,
              ...progressCounts(collection.progress),
              next: null,
            }))
          : [];

    const cardLines = state.kind === "recorded" ? (state.cardLines ?? []) : [];

    return (
      <div className={styles.box}>
        {/* Karty z tej wizyty (E6-3b) stoją w tym samym regionie `status` co potwierdzenie, więc
            czytnik ekranu odczyta je razem z nim. Przy nowej karcie jest odnośnik do skrytki (E6-4). */}
        {state.kind === "recorded" ? (
          <div role="status" tabIndex={-1} id={MESSAGE_ID} ref={focusOnMount}>
            <p className={styles.success}>{visitRecordedText(placeName)}</p>
            {cardLines.length > 0 ? (
              <div id={CARD_LINES_ID} data-testid="visit-card-lines">
                {cardLines.map((line, index) => (
                  <p key={`${index}-${line}`} className={styles.cardLine}>
                    {line}
                  </p>
                ))}
                {state.stashLink === true ? (
                  <p className={styles.cardLine}>
                    <Link href={STASH_PATH} data-testid="visit-stash-link">
                      {STASH_TEXTS.revealInStash}
                    </Link>
                  </p>
                ) : null}
              </div>
            ) : noCardEvent === null ? null : (
              <p className={styles.cardLine} data-testid="visit-no-card-line">
                {eventNoCardLine(noCardEvent.eventName)}{" "}
                <Link href={`/collections/${noCardEvent.collectionSlug}`}>
                  {EVENT_NO_CARD_LINK_LABEL}
                </Link>
              </p>
            )}
          </div>
        ) : null}
        {/* Znacznik z datą stoi na zdjęciu albo pod tytułem i przychodzi z odczytem strony; do
            tego czasu (i gdy odczyt się nie uda) jest tutaj, z dzisiejszą datą w Polsce. Po
            wizycie nic nie jest przypięte, więc na telefonie wraca zwykły dolny pasek. */}
        {visited ? null : (
          <p>
            <VisitMark>{visitedBadgeText(new Date())}</VisitMark>
          </p>
        )}
        {whatNext(items, offer)}
        {wantedEver ? (
          <WantToSeeButton
            placeId={placeId}
            collectionSlug={collectionSlug}
            initialWanted={wantedNow === true}
            onChange={onWantedChange}
          />
        ) : null}
      </div>
    );
  }

  const lost = state.kind === "failed" && state.canRetry;
  const label = lost
    ? "Spróbuj ponownie"
    : state.kind === "out_of_range" || state.kind === "inaccurate" || state.kind === "problem"
      ? "Sprawdź ponownie"
      : past === null
        ? "Potwierdzam wizytę"
        : "Potwierdzam wizytę na miejscu";

  return (
    <div className={styles.box}>
      {/* Wizyta z przeszłości ma jeden znacznik (z datą), w polu „Usuń” niżej; tu go nie powtarzamy. */}
      {/* W przypiętym pasku (telefon) jest tylko przycisk; komunikaty o lokalizacji stoją pod nim
          w treści sekcji, więc nic ich nie zasłania. Po wizycie z przeszłości przycisk jest
          drugorzędny. Stan w trakcie zapisu pokazuje wskaźnik na przycisku, nie napis. */}
      <PinnedAction>
        <button
          type="button"
          className={`button ${past === null && !pastFormOpen ? "button--primary" : "button--outline"} ${styles.action}`}
          disabled={busy || !hydrated}
          aria-busy={busy}
          onClick={() => void (lost ? retry() : check())}
        >
          {label}
        </button>
        {/* Zdanie o lokalizacji stoi przy przycisku: w przypiętym pasku (telefon) nad nim. */}
        {state.kind === "idle" ? (
          <p className={styles.hint}>
            {past === null
              ? "Nie zapisujemy współrzędnych — tylko miejsce, datę i godzinę wizyty."
              : "Potwierdź wizytę, gdy tu będziesz. Nie zapisujemy współrzędnych."}
          </p>
        ) : null}
        {/* Przy pasku (telefon: nad przyciskiem) zamknięcie widać bez przewijania do nagłówka. */}
        {closedUntil === null ? null : (
          <p className={styles.closedNote} data-testid="visit-closed-note">
            {closedBadge(closedUntil)}
          </p>
        )}
      </PinnedAction>
      <p
        className={`${styles.feedback} ${
          state.kind === "failed" || state.kind === "problem"
            ? styles.feedbackDanger
            : state.kind === "out_of_range" || state.kind === "inaccurate"
              ? styles.feedbackWarning
              : ""
        }`}
        role={state.kind === "failed" || state.kind === "problem" ? "alert" : "status"}
        ref={feedback}
      >
        {feedbackText(state, radiusM)}
      </p>
      {/* Drugorzędne akcje zostają w treści, nie w przypiętym pasku: „Zaznaczam wcześniejszą wizytę”
          (wizyta z przeszłości, decyzja P5) i „Chcę zobaczyć”. */}
      <div className={styles.secondaryActions}>
        <PastVisit
          placeId={placeId}
          existing={past}
          showMark={showPastMark}
          onSaved={() => setPastSaved(true)}
          onOpenChange={setPastFormOpen}
        />
        {/* `wantedEver`, nie stan ze strony: po usunięciu strona czyta się od nowa, a przycisk z
            komunikatem ma zostać. */}
        {past !== null && !wantedEver ? null : initialWanted === null && wantedNow === null ? (
          <p className={styles.feedback}>Lista „Chcę zobaczyć” jest chwilowo niedostępna.</p>
        ) : (
          <WantToSeeButton
            placeId={placeId}
            collectionSlug={collectionSlug}
            initialWanted={wantedNow === true}
            onChange={onWantedChange}
          />
        )}
      </div>
      {/* Zawsze przy wizycie z przeszłości (liczy się jak na miejscu, D-10): te kolekcje nie stoją
          już w „Kolekcje z tym miejscem”, więc bez tej listy zniknęłyby po odświeżeniu. */}
      {past !== null ? whatNext(summary, offer) : null}
    </div>
  );
}
