"use client";

import {
  UNAVAILABLE_MESSAGE_MAX_LENGTH,
  UNAVAILABLE_MESSAGE_MIN_LENGTH,
  UNAVAILABLE_REASONS,
  UNAVAILABLE_REASON_LABELS,
  formatUnavailableDay,
  maxUnavailableUntil,
  unavailableMessageLength,
  type StoredUnavailability,
} from "@/features/catalog/domain/place-availability";

import { Field } from "./curator-ui";
import styles from "./curator.module.css";
import { fieldHint } from "./failure-message";
import { counterAnnouncement, type UnavailabilityDraft } from "./place-unavailability-draft";

const COUNT_ID = "place-unavailable-count";

// Sekcja „Stan miejsca” edytora: przełącznik, a po zaznaczeniu data końca (włącznie), powód i
// komunikat dla odkrywców. Odznaczenie przełącznika tylko ukrywa pola; wpisany tekst zostaje do
// zapisu. `today` to dzień w Polsce z serwera, z niego biorą się granice pola daty.
export function PlaceUnavailabilityFields({
  draft,
  onChange,
  stored,
  setOn,
  today,
  refused,
  sent,
  active,
  busy,
  onClear,
}: Readonly<{
  draft: UnavailabilityDraft;
  onChange: (next: Partial<UnavailabilityDraft>) => void;
  stored: StoredUnavailability;
  /** The day the state was set (in Poland), or `null`. */
  setOn: string | null;
  today: string;
  refused: readonly string[];
  /** What the form sent last, by field name (for the sentence about hidden characters). */
  sent: Readonly<Record<string, string>> | null;
  /** The state lasted when the form was opened. */
  active: boolean;
  busy: boolean;
  onClear: () => void;
}>) {
  const hint = (name: string) => (refused.includes(name) ? fieldHint(name, sent) : undefined);
  const expired = !active && stored.until !== null;
  // Counted as the server and the database count: characters of the normalized text.
  const length = unavailableMessageLength(draft.message);

  return (
    <fieldset className={styles.fieldset}>
      <legend>Stan miejsca</legend>
      {active && stored.until !== null ? (
        <p>
          {setOn === null ? "Do " : `Od ${formatUnavailableDay(setOn)} do `}
          {formatUnavailableDay(stored.until)} włącznie.
        </p>
      ) : null}
      {expired && stored.until !== null ? (
        <p className={styles.muted}>Zamknięcie trwało do {formatUnavailableDay(stored.until)}.</p>
      ) : null}
      {expired && stored.message !== null ? (
        <details>
          <summary>Poprzedni komunikat</summary>
          <p>{stored.message}</p>
        </details>
      ) : null}
      <label className={styles.toggle}>
        <input
          type="checkbox"
          checked={draft.on}
          onChange={(event) => onChange({ on: event.target.checked, touched: true })}
        />
        Miejsce jest tymczasowo zamknięte
      </label>
      {draft.on ? (
        <>
          <div className={styles.row}>
            <Field
              id="place-unavailable-until"
              label="Do kiedy (włącznie)"
              invalidHint={
                draft.until === "" && refused.includes("unavailableUntil")
                  ? "Wybierz datę."
                  : hint("unavailableUntil")
              }
            >
              {(aria) => (
                <input
                  {...aria}
                  type="date"
                  value={draft.until}
                  min={today}
                  max={maxUnavailableUntil(today)}
                  required
                  onChange={(event) => onChange({ until: event.target.value, touched: true })}
                />
              )}
            </Field>
            <Field
              id="place-unavailable-reason"
              label="Powód"
              invalidHint={hint("unavailableReason")}
            >
              {(aria) => (
                <select
                  {...aria}
                  value={draft.reason}
                  required
                  onChange={(event) => onChange({ reason: event.target.value, touched: true })}
                >
                  <option value="">Wybierz powód</option>
                  {UNAVAILABLE_REASONS.map((value) => (
                    <option key={value} value={value}>
                      {UNAVAILABLE_REASON_LABELS[value]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
          <Field
            id="place-unavailable-message"
            label="Komunikat dla odkrywców"
            help="Nie wpisuj nazwisk ani prywatnych numerów telefonu."
            invalidHint={hint("unavailableMessage")}
          >
            {(aria) => (
              <textarea
                {...aria}
                aria-describedby={`${aria["aria-describedby"] ?? ""} ${COUNT_ID}`.trim()}
                rows={3}
                value={draft.message}
                required
                onChange={(event) => onChange({ message: event.target.value, touched: true })}
              />
            )}
          </Field>
          <p
            id={COUNT_ID}
            className={length > UNAVAILABLE_MESSAGE_MAX_LENGTH ? styles.helpOver : styles.help}
          >
            {length}/{UNAVAILABLE_MESSAGE_MAX_LENGTH} (najmniej {UNAVAILABLE_MESSAGE_MIN_LENGTH})
            {length > UNAVAILABLE_MESSAGE_MAX_LENGTH
              ? `. Za długo o ${length - UNAVAILABLE_MESSAGE_MAX_LENGTH}.`
              : ""}
          </p>
          <p role="status" aria-live="polite" className={styles.visuallyHidden}>
            {counterAnnouncement(length, UNAVAILABLE_MESSAGE_MAX_LENGTH)}
          </p>
        </>
      ) : null}
      {active ? (
        <div className={styles.actions}>
          <button
            type="button"
            className={`button button--outline ${styles.pending}`}
            aria-disabled={busy}
            onClick={() => {
              if (!busy) {
                onClear();
              }
            }}
          >
            Miejsce znów otwarte
          </button>
        </div>
      ) : null}
    </fieldset>
  );
}
