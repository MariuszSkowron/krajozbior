"use client";

import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";

import { MAX_EVENT_PLACES } from "@/features/events/domain/limits";
import {
  PICKER_FILTERS,
  PICKER_FILTER_LABELS,
  countSelected,
  isExcluded,
  selectAllVisible,
  skippedMessage,
  visiblePlaces,
  type PickerFilter,
  type PickerPlace,
} from "@/features/events/domain/place-picker";

import { callApi } from "./curator-api";
import { failed, Field, FeedbackRegion, type Feedback } from "./curator-ui";
import styles from "./curator.module.css";
import { describeEventFailure } from "./events-failure";
import { SAVE_PENDING_LABEL } from "./events-questions";
import eventStyles from "./events.module.css";

type EventPlacesProps = Readonly<{
  collectionId: string;
  eventId: string;
  version: number;
  /** The stored scope: ids of the selected places. */
  placeIds: readonly string[];
  /** The places of the collection, in its order. */
  places: readonly PickerPlace[];
  onSaved: (message: string) => void;
  /** The card waits for the refreshed data: the button keeps saying "Zapisuję…" (K5-03, T-28). */
  busy?: boolean;
}>;

const EXCLUDED_NOTE = "Miejsce kultu, pamięci lub teren wojskowy — bez kart";

// The choice of places of one event (spec E6, 5.4, D-E6-12): search, a filter of the state, "select
// all visible", "clear all" and a counter in a polite live region. The filter only narrows the list
// on the screen; the whole selection is saved in one request. A marked place is on the list but
// cannot be ticked, and says why.
export function EventPlaces({
  collectionId,
  eventId,
  version,
  placeIds,
  places,
  onSaved,
  busy = false,
}: EventPlacesProps) {
  const router = useRouter();
  const uid = useId();
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    // A place that left the collection or got marked since is not part of the choice: the server
    // would refuse it, and it gives no card anyway.
    () =>
      new Set(
        placeIds.filter((id) => places.some((place) => place.id === id && !isExcluded(place))),
      ),
  );
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<PickerFilter>("all");
  // The sentence after "select all visible" (how many marked places were skipped); gone at the
  // next change.
  const [note, setNote] = useState("");
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [pending, setPending] = useState(false);
  const [reported, setReported] = useState(0);

  const visible = useMemo(
    () => visiblePlaces(places, { query, filter, selected }),
    [places, query, filter, selected],
  );
  const count = countSelected(places, selected);
  const total = places.length;
  const counter = `Zaznaczono ${count} z ${total} ${total === 1 ? "miejsca" : "miejsc"}`;

  function toggle(id: string, checked: boolean) {
    const next = new Set(selected);

    if (checked) {
      next.add(id);
    } else {
      next.delete(id);
    }

    setSelected(next);
    setNote("");
  }

  function selectVisible() {
    const result = selectAllVisible(selected, visible);

    setSelected(result.selected);
    setNote(result.skipped > 0 ? skippedMessage(result.skipped) : "");
  }

  async function save() {
    if (pending || busy) {
      return;
    }

    setPending(true);

    const result = await callApi<{ version: number }>(
      "PUT",
      `/api/curator/collections/${collectionId}/events/${eventId}/places`,
      "collection",
      { version: Math.max(version, reported), placeIds: [...selected] },
      describeEventFailure,
    );

    setPending(false);

    if (result.ok) {
      setReported(result.value.version);
      setFeedback(null);
      // The card refreshes the data and shows the result (K5-03): the picker does not.
      onSaved(`Zapisano miejsca wydarzenia: ${count}.`);
    } else {
      setFeedback(failed(result.failure));
    }
  }

  return (
    <div className={eventStyles.picker}>
      <FeedbackRegion
        feedback={feedback}
        onReload={() => {
          setFeedback({ kind: "info", message: "Wczytano aktualny stan wydarzenia." });
          router.refresh();
        }}
      />
      <div className={eventStyles.pickerTools}>
        <div className={eventStyles.search}>
          <Field id={`${uid}-search`} label="Szukaj w nazwie i adresie">
            {(aria) => (
              <input
                {...aria}
                type="search"
                value={query}
                autoComplete="off"
                onChange={(event) => setQuery(event.currentTarget.value)}
              />
            )}
          </Field>
        </div>
        <Field id={`${uid}-filter`} label="Pokaż">
          {(aria) => (
            <select
              {...aria}
              value={filter}
              onChange={(event) => setFilter(event.currentTarget.value as PickerFilter)}
            >
              {PICKER_FILTERS.map((value) => (
                <option key={value} value={value}>
                  {PICKER_FILTER_LABELS[value]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <button type="button" className="button button--outline" onClick={selectVisible}>
          Zaznacz wszystkie widoczne
        </button>
        <button
          type="button"
          className="button button--outline"
          onClick={() => {
            setSelected(new Set());
            setNote("");
          }}
        >
          Odznacz wszystkie
        </button>
      </div>
      <p
        className={eventStyles.counter}
        role="status"
        aria-live="polite"
        data-testid="picker-counter"
      >
        {counter}
        {note === "" ? "" : `. ${note}`}
      </p>
      {visible.length === 0 ? (
        <p className={styles.muted}>Żadne miejsce nie pasuje.</p>
      ) : (
        <ul className={eventStyles.pickerList} aria-label="Miejsca kolekcji">
          {visible.map((place) => {
            const excluded = isExcluded(place);
            const id = `${uid}-place-${place.id}`;

            return (
              <li key={place.id} className={eventStyles.pickerRow}>
                <input
                  id={id}
                  type="checkbox"
                  checked={selected.has(place.id)}
                  disabled={excluded}
                  aria-describedby={excluded ? `${id}-note` : undefined}
                  onChange={(event) => toggle(place.id, event.currentTarget.checked)}
                />
                <label htmlFor={id}>
                  <span className={eventStyles.placeName}>{place.name}</span>
                  {place.address === "" ? null : (
                    <span className={styles.muted}>{place.address}</span>
                  )}
                  {place.closed ? <span className={styles.muted}>Zamknięte czasowo</span> : null}
                </label>
                {excluded ? (
                  <p id={`${id}-note`} className={eventStyles.pickerNote}>
                    {EXCLUDED_NOTE}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <p className={styles.help}>
        Wydarzenie ma najwyżej {MAX_EVENT_PLACES} miejsc. Filtr zmienia tylko widok listy, zapis
        obejmuje wszystkie zaznaczone miejsca.
      </p>
      <div className={styles.actions}>
        <button
          type="button"
          className={`button button--primary ${styles.pending}`}
          aria-disabled={pending || busy}
          onClick={save}
        >
          {pending || busy ? SAVE_PENDING_LABEL : "Zapisz miejsca"}
        </button>
      </div>
    </div>
  );
}
