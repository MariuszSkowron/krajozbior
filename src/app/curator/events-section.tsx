"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { flushSync } from "react-dom";

import { StatusBadge } from "@/design-system/components/status-badge";
import { legendaryCategoryLabel } from "@/design-system/components/legendary-card";
import { formatEventRange } from "@/features/events/domain/event-format";
import { EXPECTED_ATTENDANCE_LABELS } from "@/features/events/domain/event-input";
import {
  canChangeStatus,
  canDeleteEvent,
  eventEditRule,
  eventPhase,
} from "@/features/events/domain/event-window";
import type { PickerPlace } from "@/features/events/domain/place-picker";

import { callApi } from "./curator-api";
import { failed, FeedbackRegion, type Feedback } from "./curator-ui";
import styles from "./curator.module.css";
import { EventForm, type PanelEvent } from "./events-form";
import { describeEventFailure } from "./events-failure";
import { EventPlaces } from "./events-places";
import { PENDING_LABELS, QUESTIONS, type Question } from "./events-questions";
import eventStyles from "./events.module.css";

type EventsSectionProps = Readonly<{
  collectionId: string;
  collectionTitle: string;
  /** `null`: the events could not be read (the rest of the editor works). */
  events: readonly PanelEvent[] | null;
  /** The places of the collection in its order, for the choice of places of an event. */
  places: readonly PickerPlace[];
  /** EVENTS_ANNOUNCE_ENABLED (D-E6-8). */
  announceEnabled: boolean;
  /** The moment of the server render: the phase of an event is the same on the server and here. */
  nowIso: string;
}>;

// The section "Wydarzenia z kartą specjalną" of the editor of a collection (spec E6, E6-S1, 5.4).
// Rules live on the server; this lists the events, opens the forms and sends the requests.
export function EventsSection({
  collectionId,
  collectionTitle,
  events,
  places,
  announceEnabled,
  nowIso,
}: EventsSectionProps) {
  const [creating, setCreating] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [saved, setSaved] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const done = (message: string) => {
    setFeedback({ kind: "success", message });
    setSaved((count) => count + 1);
  };

  // A deleted draft leaves no card to move the focus to: the heading of the section does.
  const deleted = (message: string) => {
    done(message);
    headingRef.current?.focus();
  };

  return (
    <section aria-labelledby="events-heading" className={styles.section}>
      <h2 id="events-heading" ref={headingRef} tabIndex={-1}>
        Wydarzenia z kartą specjalną
      </h2>
      <div className={eventStyles.intro}>
        <p>
          Kto w czasie wydarzenia potwierdzi wizytę na miejscu, dostanie kartę legendarną. Karta nie
          może być warunkiem nagrody.
        </p>
        {announceEnabled ? null : (
          <p className={styles.notice}>
            Ogłaszanie wydarzeń jest wyłączone. Możesz zapisywać szkice.
          </p>
        )}
      </div>
      <FeedbackRegion feedback={feedback} announceKey={saved} />
      {events === null ? (
        <p>Nie udało się wczytać wydarzeń. Odśwież stronę.</p>
      ) : (
        <>
          {events.length === 0 ? (
            <p className={styles.empty}>Ta kolekcja nie ma jeszcze wydarzeń.</p>
          ) : (
            <ul className={eventStyles.list}>
              {events.map((event) => (
                <EventItem
                  key={event.id}
                  event={event}
                  collectionId={collectionId}
                  collectionTitle={collectionTitle}
                  places={places}
                  announceEnabled={announceEnabled}
                  now={new Date(nowIso)}
                  onDone={done}
                  onDeleted={deleted}
                />
              ))}
            </ul>
          )}
          {creating ? (
            <EventForm
              collectionId={collectionId}
              collectionTitle={collectionTitle}
              onSaved={(message) => {
                setCreating(false);
                done(message);
              }}
              onCancel={() => setCreating(false)}
            />
          ) : (
            <div className={styles.actions}>
              <button
                type="button"
                className="button button--outline"
                onClick={() => setCreating(true)}
              >
                Nowe wydarzenie
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

type Panel = "none" | "edit" | "places";

// How long the card stays locked waiting for the refreshed data, at most (the refresh may fail).
const SETTLE_LIMIT_MS = 10_000;

function EventItem({
  event,
  collectionId,
  collectionTitle,
  places,
  announceEnabled,
  now,
  onDone,
  onDeleted,
}: Readonly<{
  event: PanelEvent;
  collectionId: string;
  collectionTitle: string;
  places: readonly PickerPlace[];
  announceEnabled: boolean;
  now: Date;
  onDone: (message: string) => void;
  onDeleted: (message: string) => void;
}>) {
  const router = useRouter();
  const [panel, setPanel] = useState<Panel>("none");
  const [listOpen, setListOpen] = useState(false);
  const [asking, setAsking] = useState<Question>("cancel");
  const [sent, setSent] = useState<Question>("announce");
  const [cardFeedback, setCardFeedback] = useState<Feedback | null>(null);
  const [announced, setAnnounced] = useState(0);
  // The version of the event the request was sent for; while the card still shows it, the
  // refreshed data has not arrived (the version rises with every change), so the card stays locked.
  const [settlingFrom, setSettlingFrom] = useState<number | null>(null);
  const [requesting, startTransition] = useTransition();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  // The version the focus waits to leave: set when a request succeeds, handled by the effect below
  // once the card renders newer data (or dropped when the lock goes off without it).
  const focusAfter = useRef<number | null>(null);
  const settleTimer = useRef<number | null>(null);

  // The timer of the lock does not outlive the card.
  useEffect(
    () => () => {
      if (settleTimer.current !== null) {
        window.clearTimeout(settleTimer.current);
      }
    },
    [],
  );

  const settling = settlingFrom !== null && settlingFrom === event.version;
  const busy = requesting || settling;

  // The result is in and the card shows the new state: the focus goes to the heading of the card.
  // Keyed on the version of the rendered data, not on `settling`: the new data and the start of
  // the lock may reach the card in one commit, so `settling` never has to turn true.
  useEffect(() => {
    if (focusAfter.current !== null && focusAfter.current !== event.version) {
      focusAfter.current = null;
      headingRef.current?.focus();
    }
  }, [event.version]);

  const span = { startsAt: new Date(event.startsAt), endsAt: new Date(event.endsAt) };
  const phase = eventPhase(span, now);
  const rule = eventEditRule(event.status, phase);
  const cancelled = event.status === "cancelled";
  const canEdit =
    !cancelled && rule !== "read_only" && (rule === "free" || event.status === "announced");
  const canPlaces = !cancelled && event.scope === "selected_places" && phase === "upcoming";
  // After the start (or the cancellation) the scope no longer changes: the list is read-only.
  const canShowPlaces = event.scope === "selected_places" && !canPlaces;
  const scopeIds = new Set(event.placeIds);
  const shownPlaces = places.filter((place) => scopeIds.has(place.id));
  // Without the switch there is nothing to announce with: the notice above the list says so.
  const canAnnounce = announceEnabled && canChangeStatus(event.status, "announced", phase);
  const canCancel = canChangeStatus(event.status, "cancelled", phase);
  const canDelete = canDeleteEvent(event.status);
  const base = `/api/curator/collections/${collectionId}/events/${event.id}`;

  const ask = (question: Question) => {
    if (busy) {
      return;
    }

    // The window opens only after it shows the new question (a screen reader reads its name when
    // it opens): `flushSync` renders the state before `showModal`.
    flushSync(() => setAsking(question));
    dialogRef.current?.showModal();

    // A destructive action does not wait under the default focus: it starts on "Wróć".
    if (QUESTIONS[question].danger) {
      backRef.current?.focus();
    }
  };

  // The request runs in a transition, and the refresh after it too (a state change after `await`
  // needs its own `startTransition`), so the card is locked from the click until it shows the new
  // state, not only until the answer of the server.
  function send(
    question: Question,
    method: "POST" | "DELETE",
    path: string,
    body: Readonly<Record<string, unknown>> | undefined,
    doneMessage: string,
  ) {
    if (busy) {
      return;
    }

    const version = event.version;

    setSent(question);
    setCardFeedback(null);
    startTransition(async () => {
      const result = await callApi(
        method,
        `${base}${path}`,
        "collection",
        body,
        describeEventFailure,
      );

      startTransition(() => {
        if (!result.ok) {
          setCardFeedback(failed(result.failure));

          return;
        }

        setSettlingFrom(version);
        if (settleTimer.current !== null) {
          window.clearTimeout(settleTimer.current);
        }

        // After the limit the lock only goes off; the focus stays where the user has it.
        settleTimer.current = window.setTimeout(() => {
          settleTimer.current = null;
          focusAfter.current = null;
          setSettlingFrom(null);
        }, SETTLE_LIMIT_MS);

        if (question === "delete") {
          onDeleted(doneMessage);
        } else {
          focusAfter.current = version;
          setCardFeedback({ kind: "success", message: doneMessage });
          setAnnounced((count) => count + 1);
        }

        router.refresh();
      });
    });
  }

  const confirm = () => {
    dialogRef.current?.close();

    if (asking === "announce") {
      send("announce", "POST", "/announce", { version: event.version }, "Wydarzenie ogłoszone.");
    } else if (asking === "cancel") {
      send("cancel", "POST", "/cancel", { version: event.version }, "Wydarzenie odwołane.");
    } else {
      send("delete", "DELETE", "", undefined, "Szkic usunięty.");
    }
  };

  const labelOf = (question: Question, idle: string) =>
    busy && sent === question ? PENDING_LABELS[question] : idle;

  const badge =
    event.status === "cancelled" ? (
      <StatusBadge tone="warning">Odwołane</StatusBadge>
    ) : event.status === "draft" ? (
      <StatusBadge tone="neutral">Szkic</StatusBadge>
    ) : phase === "ended" ? (
      <StatusBadge tone="neutral">Zakończone</StatusBadge>
    ) : phase === "running" ? (
      <StatusBadge tone="success">Trwa</StatusBadge>
    ) : (
      <StatusBadge tone="success">Ogłoszone</StatusBadge>
    );

  const dialogText = QUESTIONS[asking];

  return (
    <li className={eventStyles.item} data-testid="event-item">
      <div className={eventStyles.itemHead}>
        <h3 ref={headingRef} tabIndex={-1}>
          {event.name}
        </h3>
        <span className={styles.onCard}>{badge}</span>
      </div>
      <div className={eventStyles.facts}>
        <p>{formatEventRange(span.startsAt, span.endsAt)}</p>
        <p className={styles.muted}>
          Karta: {legendaryCategoryLabel(event.cardCategory)}.{" "}
          {event.scope === "all_places"
            ? "Wszystkie miejsca kolekcji."
            : `Wybrane miejsca: ${event.placeIds.length}.`}
          {event.expectedAttendance === null
            ? ""
            : ` Uczestnicy: ${EXPECTED_ATTENDANCE_LABELS[event.expectedAttendance]}.`}
        </p>
        {event.description === null ? null : <p>{event.description}</p>}
      </div>
      <div className={styles.actions}>
        {canEdit ? (
          <button
            type="button"
            className={`button button--outline ${styles.pending}`}
            aria-expanded={panel === "edit"}
            aria-disabled={busy}
            onClick={() => (busy ? undefined : setPanel(panel === "edit" ? "none" : "edit"))}
          >
            {rule === "extend_end_only" ? "Przedłuż koniec" : "Edytuj"}
          </button>
        ) : null}
        {canPlaces ? (
          <button
            type="button"
            className={`button button--outline ${styles.pending}`}
            aria-expanded={panel === "places"}
            aria-disabled={busy}
            onClick={() => (busy ? undefined : setPanel(panel === "places" ? "none" : "places"))}
          >
            Miejsca
          </button>
        ) : null}
        {canShowPlaces ? (
          <button
            type="button"
            className="button button--outline"
            aria-expanded={listOpen}
            aria-controls={`${event.id}-places`}
            onClick={() => setListOpen(!listOpen)}
          >
            {listOpen ? "Ukryj miejsca" : `Pokaż miejsca (${event.placeIds.length})`}
          </button>
        ) : null}
        {canAnnounce ? (
          <button
            type="button"
            className={`button button--primary ${styles.pending}`}
            aria-disabled={busy}
            onClick={() => ask("announce")}
          >
            {labelOf("announce", "Ogłoś")}
          </button>
        ) : null}
        {canCancel ? (
          <button
            type="button"
            className={`button button--outline ${styles.pending}`}
            aria-disabled={busy}
            onClick={() => ask("cancel")}
          >
            {labelOf("cancel", "Odwołaj")}
          </button>
        ) : null}
        {canDelete ? (
          <button
            type="button"
            className={`button button--danger ${styles.pending}`}
            aria-disabled={busy}
            onClick={() => ask("delete")}
          >
            {labelOf("delete", "Usuń")}
          </button>
        ) : null}
      </div>
      <FeedbackRegion feedback={cardFeedback} announceKey={announced} />
      {canShowPlaces && listOpen ? (
        <ul id={`${event.id}-places`} className={eventStyles.readOnlyPlaces}>
          {shownPlaces.map((place) => (
            <li key={place.id}>
              {place.name}
              {place.address === "" ? null : (
                <>
                  {" "}
                  <span className={styles.muted}>{place.address}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {/* A panel shows only while its action is still allowed: after the cancellation none is left. */}
      {panel === "edit" && canEdit ? (
        <EventForm
          collectionId={collectionId}
          collectionTitle={collectionTitle}
          event={event}
          endOnly={rule === "extend_end_only"}
          onSaved={(message) => {
            setPanel("none");
            onDone(message);
          }}
          onCancel={() => setPanel("none")}
        />
      ) : null}
      {panel === "places" && canPlaces ? (
        <EventPlaces
          collectionId={collectionId}
          eventId={event.id}
          version={event.version}
          placeIds={event.placeIds}
          places={places}
          onSaved={onDone}
        />
      ) : null}
      <dialog ref={dialogRef} className={styles.dialog} aria-labelledby={`${event.id}-ask`}>
        <h2 id={`${event.id}-ask`}>{dialogText.title}</h2>
        <p>{dialogText.text}</p>
        <div className={styles.actions}>
          <button
            type="button"
            className={`button ${dialogText.danger ? "button--danger" : "button--primary"}`}
            onClick={confirm}
          >
            {dialogText.confirm}
          </button>
          <button
            ref={backRef}
            type="button"
            className="button button--outline"
            onClick={() => dialogRef.current?.close()}
          >
            Wróć
          </button>
        </div>
      </dialog>
    </li>
  );
}
