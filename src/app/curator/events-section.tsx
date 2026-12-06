"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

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

  const done = (message: string) => {
    setFeedback({ kind: "success", message });
    setSaved((count) => count + 1);
  };

  return (
    <section aria-labelledby="events-heading" className={styles.section}>
      <h2 id="events-heading">Wydarzenia z kartą specjalną</h2>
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
                  onFeedback={setFeedback}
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

function EventItem({
  event,
  collectionId,
  collectionTitle,
  places,
  announceEnabled,
  now,
  onDone,
  onFeedback,
}: Readonly<{
  event: PanelEvent;
  collectionId: string;
  collectionTitle: string;
  places: readonly PickerPlace[];
  announceEnabled: boolean;
  now: Date;
  onDone: (message: string) => void;
  onFeedback: (feedback: Feedback) => void;
}>) {
  const router = useRouter();
  const [panel, setPanel] = useState<Panel>("none");
  const [pending, setPending] = useState(false);
  const [asking, setAsking] = useState<"cancel" | "delete">("cancel");
  const dialogRef = useRef<HTMLDialogElement>(null);

  const span = { startsAt: new Date(event.startsAt), endsAt: new Date(event.endsAt) };
  const phase = eventPhase(span, now);
  const rule = eventEditRule(event.status, phase);
  const cancelled = event.status === "cancelled";
  const canEdit =
    !cancelled && rule !== "read_only" && (rule === "free" || event.status === "announced");
  const canPlaces = !cancelled && event.scope === "selected_places" && phase === "upcoming";
  // Without the switch there is nothing to announce with: the notice above the list says so.
  const canAnnounce = announceEnabled && canChangeStatus(event.status, "announced", phase);
  const canCancel = canChangeStatus(event.status, "cancelled", phase);
  const canDelete = canDeleteEvent(event.status, phase);
  const base = `/api/curator/collections/${collectionId}/events/${event.id}`;

  async function send(
    method: "POST" | "DELETE",
    path: string,
    body: Readonly<Record<string, unknown>> | undefined,
    doneMessage: string,
  ) {
    if (pending) {
      return;
    }

    setPending(true);

    const result = await callApi(
      method,
      `${base}${path}`,
      "collection",
      body,
      describeEventFailure,
    );

    setPending(false);
    dialogRef.current?.close();

    if (result.ok) {
      onDone(doneMessage);
      router.refresh();
    } else {
      onFeedback(failed(result.failure));
    }
  }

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

  return (
    <li className={eventStyles.item} data-testid="event-item">
      <div className={eventStyles.itemHead}>
        <h3>{event.name}</h3>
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
            className="button button--outline"
            aria-expanded={panel === "edit"}
            onClick={() => setPanel(panel === "edit" ? "none" : "edit")}
          >
            {rule === "extend_end_only" ? "Przedłuż koniec" : "Edytuj"}
          </button>
        ) : null}
        {canPlaces ? (
          <button
            type="button"
            className="button button--outline"
            aria-expanded={panel === "places"}
            onClick={() => setPanel(panel === "places" ? "none" : "places")}
          >
            Miejsca
          </button>
        ) : null}
        {canAnnounce ? (
          <button
            type="button"
            className={`button button--primary ${styles.pending}`}
            aria-disabled={pending}
            onClick={() =>
              send("POST", "/announce", { version: event.version }, "Wydarzenie ogłoszone.")
            }
          >
            Ogłoś
          </button>
        ) : null}
        {canCancel ? (
          <button
            type="button"
            className="button button--outline"
            onClick={() => {
              setAsking("cancel");
              dialogRef.current?.showModal();
            }}
          >
            Odwołaj
          </button>
        ) : null}
        {canDelete ? (
          <button
            type="button"
            className="button button--danger"
            onClick={() => {
              setAsking("delete");
              dialogRef.current?.showModal();
            }}
          >
            Usuń
          </button>
        ) : null}
      </div>
      {panel === "edit" ? (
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
      {panel === "places" ? (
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
        <h2 id={`${event.id}-ask`}>
          {asking === "cancel" ? "Odwołać wydarzenie?" : "Usunąć wydarzenie?"}
        </h2>
        <p>
          {asking === "cancel"
            ? "Odwołania nie cofniesz. Przyznane karty zostają."
            : "Tego nie da się cofnąć."}
        </p>
        <div className={styles.actions}>
          <button
            type="button"
            className={`button button--danger ${styles.pending}`}
            aria-disabled={pending}
            onClick={() =>
              asking === "cancel"
                ? send("POST", "/cancel", { version: event.version }, "Wydarzenie odwołane.")
                : send("DELETE", "", undefined, "Wydarzenie usunięte.")
            }
          >
            {asking === "cancel" ? "Odwołaj wydarzenie" : "Usuń wydarzenie"}
          </button>
          <button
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
