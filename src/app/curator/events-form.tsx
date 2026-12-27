"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type FormEvent } from "react";

import {
  LegendaryCard,
  legendaryCategories,
  legendaryCategoryLabel,
} from "@/design-system/components/legendary-card";
import { DEFAULT_CARD_CATEGORY, type CardCategory } from "@/features/events/domain/card-category";
import {
  EVENT_DESCRIPTION_MAX_LENGTH,
  EVENT_NAME_MAX_LENGTH,
  EVENT_NAME_MIN_LENGTH,
  EXPECTED_ATTENDANCES,
  EXPECTED_ATTENDANCE_LABELS,
  attendanceNeedsContact,
  isExpectedAttendance,
  type EventScope,
  type ExpectedAttendance,
} from "@/features/events/domain/event-input";
import {
  formatEventDate,
  inputToInstant,
  instantToInput,
} from "@/features/events/domain/event-format";
import { CONTACT_EMAIL } from "@/features/legal/domain/legal-pages";

import { callApi } from "./curator-api";
import { fieldHints, type Failure } from "./failure-message";
import { failed, Field, FeedbackRegion, type Feedback } from "./curator-ui";
import styles from "./curator.module.css";
import { describeEventFailure } from "./events-failure";
import { SAVE_PENDING_LABEL } from "./events-questions";
import eventStyles from "./events.module.css";

/** An event as the panel gets it from the server: instants as ISO text. */
export type PanelEvent = Readonly<{
  id: string;
  name: string;
  description: string | null;
  startsAt: string;
  endsAt: string;
  scope: EventScope;
  status: "draft" | "announced" | "cancelled";
  cardCategory: CardCategory;
  expectedAttendance: ExpectedAttendance | null;
  version: number;
  placeIds: readonly string[];
}>;

type EventFormProps = Readonly<{
  collectionId: string;
  collectionTitle: string;
  /** Set when an event is edited; absent for a new one. */
  event?: PanelEvent;
  /** A running event only gets a later end (D-E6-4): the other fields are not shown. */
  endOnly?: boolean;
  /**
   * The save went through. The owner refreshes the data (the form no longer does), and a new event
   * comes with the id the server gave it, so the owner can tell when its card is on the list.
   */
  onSaved: (message: string, eventId?: string) => void;
  onCancel: () => void;
  /** The owner waits for the refreshed data: the button keeps saying "Zapisuję…" (K5-03, T-28). */
  busy?: boolean;
  /** "Ogłoś" was refused because of a field of this form: the form shows it and moves the focus there. */
  refusal?: Failure | null;
}>;

const FIELDS = {
  eventName: ["event-name", "Nazwa wydarzenia"],
  eventDescription: ["event-description", "Opis (nieobowiązkowy)"],
  startsAt: ["event-starts", "Początek"],
  endsAt: ["event-ends", "Koniec"],
  scope: ["event-scope", "Zakres"],
  cardCategory: ["event-category", "Kategoria karty"],
  expectedAttendance: ["event-attendance", "Spodziewana liczba uczestników"],
} as const;

// Regulamin, rozdz. 10: karta nie bywa warunkiem nagrody, a miejsca kultu, pamięci i wojskowe
// dają kartę tylko wtedy, gdy nikt ich nie oznaczył. Samo zdanie, bez wykrywania słów.
const DESCRIPTION_RULE = "Nie uzależniaj nagrody od karty i nie pisz w opisie o nagrodach.";
// Opis jest publiczny (P-4, T-13): stoi w pasku wydarzenia na stronie kolekcji.
const DESCRIPTION_PUBLIC = "Widać go na stronie kolekcji.";
const SCOPE_RULE =
  "Miejsca kultu, pamięci i tereny wojskowe oznacz w ich ustawieniach, inaczej dadzą kartę.";

const AMBIGUOUS_NOTE = "Ta godzina powtarza się przy zmianie czasu. Liczymy pierwszą (czas letni).";

// The two ranges that ask for contact (attendanceNeedsContact), with the beginning of the sentence.
const CONTACT_REASON: Readonly<Record<"100_500" | "over_500", string>> = {
  "100_500": "Przy 100–500 osobach",
  over_500: "Przy ponad 500 osobach",
};

// The form of one event (spec E6, E6-S1, 5.4): name, times in Polish time, scope, the look of the
// card with a preview, the expected number of participants. Rules live on the server; this only
// sends the request and tells the answer.
export function EventForm({
  collectionId,
  collectionTitle,
  event,
  endOnly = false,
  onSaved,
  onCancel,
  busy = false,
  refusal = null,
}: EventFormProps) {
  const router = useRouter();
  const uid = useId();
  const [name, setName] = useState(event?.name ?? "");
  const [description, setDescription] = useState(event?.description ?? "");
  const [startsAt, setStartsAt] = useState(event ? instantToInput(new Date(event.startsAt)) : "");
  const [endsAt, setEndsAt] = useState(event ? instantToInput(new Date(event.endsAt)) : "");
  const [scope, setScope] = useState<EventScope>(event?.scope ?? "all_places");
  const [category, setCategory] = useState<CardCategory>(
    event?.cardCategory ?? DEFAULT_CARD_CATEGORY,
  );
  const [attendance, setAttendance] = useState<string>(event?.expectedAttendance ?? "");
  const [feedback, setFeedback] = useState<Feedback | null>(
    refusal === null ? null : failed(refusal),
  );
  const [shownRefusal, setShownRefusal] = useState(refusal);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);

  // A refusal that comes, or goes with the next try, while the form is open: what is typed stays,
  // and so does the answer to a save of the form.
  if (refusal !== shownRefusal) {
    setShownRefusal(refusal);

    if (refusal !== null) {
      setFeedback(failed(refusal));
    } else if (feedback?.kind === "error" && feedback.message === shownRefusal?.message) {
      setFeedback(null);
    }
  }

  // After the summary has taken the focus (its effect runs first): the field to fill in takes it.
  useEffect(() => {
    const first = (Object.keys(FIELDS) as (keyof typeof FIELDS)[]).find((field) =>
      refusal?.fields.includes(field),
    );

    if (first !== undefined) {
      document.getElementById(`${uid}-${FIELDS[first][0]}`)?.focus();
    }
  }, [refusal, uid]);

  const start = inputToInstant(startsAt);
  const end = inputToInstant(endsAt);
  const expected = isExpectedAttendance(attendance) ? attendance : null;
  const refused = feedback?.kind === "error" ? feedback.fields : [];
  // A refusal of the server names the field only after a send; a time that cannot be read is
  // refused here, before any request.
  const unreadable = (field: "startsAt" | "endsAt", time: typeof start) =>
    sent && !time.ok ? [field] : [];
  const flagged = new Set([
    ...refused,
    ...unreadable("startsAt", start),
    ...unreadable("endsAt", end),
  ]);
  const hint = (field: keyof typeof FIELDS) => {
    if (!flagged.has(field)) {
      return undefined;
    }

    const rule = (feedback?.kind === "error" && feedback.hints?.[field]) || hintOf(field);

    return field === "startsAt"
      ? timeHint(start, rule)
      : field === "endsAt"
        ? timeHint(end, rule)
        : rule;
  };

  async function submit(submitEvent: FormEvent<HTMLFormElement>) {
    submitEvent.preventDefault();

    if (pending || busy) {
      return;
    }

    setSent(true);

    if (!end.ok || (!endOnly && !start.ok)) {
      setFeedback(
        failed({
          message: "Popraw zaznaczone pola i zapisz jeszcze raz.",
          fields: [...(!endOnly && !start.ok ? ["startsAt"] : []), ...(!end.ok ? ["endsAt"] : [])],
          stale: false,
        }),
      );

      return;
    }

    setPending(true);

    const body = endOnly
      ? { version: event?.version, endsAt: end.instant.toISOString() }
      : {
          ...(event === undefined ? {} : { version: event.version }),
          name,
          description,
          startsAt: start.ok ? start.instant.toISOString() : "",
          endsAt: end.instant.toISOString(),
          scope,
          cardCategory: category,
          expectedAttendance: expected,
        };
    const result =
      event === undefined
        ? await callApi<{ id?: string } | null>(
            "POST",
            `/api/curator/collections/${collectionId}/events`,
            "collection",
            body,
            describeEventFailure,
          )
        : await callApi<{ id?: string } | null>(
            "PATCH",
            `/api/curator/collections/${collectionId}/events/${event.id}`,
            "collection",
            body,
            describeEventFailure,
          );

    setPending(false);

    if (result.ok) {
      setFeedback(null);
      // The owner refreshes the data and shows the result at the event (K5-03): the form does not.
      onSaved(
        event === undefined
          ? scope === "selected_places"
            ? "Zapisano szkic wydarzenia. Wybierz jego miejsca."
            : "Zapisano szkic wydarzenia."
          : "Zapisano zmiany wydarzenia.",
        result.value?.id,
      );
    } else {
      setFeedback(failed(result.failure));
    }
  }

  const heading = `${uid}-heading`;

  return (
    <form
      className={styles.form}
      onSubmit={submit}
      aria-labelledby={heading}
      noValidate
      data-testid="event-form"
    >
      <h3 id={heading}>
        {event === undefined
          ? "Nowe wydarzenie"
          : endOnly
            ? "Przedłuż koniec wydarzenia"
            : "Edycja wydarzenia"}
      </h3>
      <FeedbackRegion
        feedback={feedback}
        fields={Object.fromEntries(
          Object.entries(FIELDS).map(([key, [id, label]]) => [key, [`${uid}-${id}`, label]]),
        )}
        onReload={() => {
          setFeedback({ kind: "info", message: "Wczytano aktualny stan wydarzenia." });
          router.refresh();
        }}
      />
      {endOnly ? (
        <p>
          Wydarzenie trwa. Możesz tylko przedłużyć jego koniec (najwyżej do 14 dni od początku).
        </p>
      ) : (
        <>
          <Field
            id={`${uid}-${FIELDS.eventName[0]}`}
            label={FIELDS.eventName[1]}
            help={`Od ${EVENT_NAME_MIN_LENGTH} do ${EVENT_NAME_MAX_LENGTH} znaków.`}
            invalidHint={hint("eventName")}
          >
            {(aria) => (
              <input
                {...aria}
                name="name"
                type="text"
                value={name}
                maxLength={EVENT_NAME_MAX_LENGTH}
                autoComplete="off"
                onChange={(input) => setName(input.currentTarget.value)}
              />
            )}
          </Field>
          <Field
            id={`${uid}-${FIELDS.eventDescription[0]}`}
            label={FIELDS.eventDescription[1]}
            help={`${description.replace(/\r\n?/g, "\n").length} / ${EVENT_DESCRIPTION_MAX_LENGTH} znaków.`}
            invalidHint={hint("eventDescription")}
          >
            {(aria) => (
              <textarea
                {...aria}
                aria-describedby={[aria["aria-describedby"], `${uid}-description-rule`]
                  .filter(Boolean)
                  .join(" ")}
                name="description"
                rows={3}
                value={description}
                onChange={(input) => setDescription(input.currentTarget.value)}
              />
            )}
          </Field>
          <p id={`${uid}-description-rule`} className={styles.help}>
            {DESCRIPTION_PUBLIC} {DESCRIPTION_RULE}
          </p>
        </>
      )}
      <div className={styles.row}>
        {endOnly ? null : (
          <Field
            id={`${uid}-${FIELDS.startsAt[0]}`}
            label={FIELDS.startsAt[1]}
            help={start.ok && start.ambiguous ? AMBIGUOUS_NOTE : "Czas w Polsce."}
            invalidHint={hint("startsAt")}
          >
            {(aria) => (
              <input
                {...aria}
                name="startsAt"
                type="datetime-local"
                value={startsAt}
                onChange={(input) => setStartsAt(input.currentTarget.value)}
              />
            )}
          </Field>
        )}
        <Field
          id={`${uid}-${FIELDS.endsAt[0]}`}
          label={FIELDS.endsAt[1]}
          help={end.ok && end.ambiguous ? AMBIGUOUS_NOTE : "Czas w Polsce."}
          invalidHint={hint("endsAt")}
        >
          {(aria) => (
            <input
              {...aria}
              name="endsAt"
              type="datetime-local"
              value={endsAt}
              onChange={(input) => setEndsAt(input.currentTarget.value)}
            />
          )}
        </Field>
      </div>
      {endOnly ? null : (
        <>
          <fieldset
            className={styles.fieldset}
            id={`${uid}-${FIELDS.scope[0]}`}
            aria-describedby={`${uid}-scope-rule`}
          >
            <legend>{FIELDS.scope[1]}</legend>
            <div className={eventStyles.radios}>
              {(
                [
                  ["all_places", "Wszystkie miejsca kolekcji"],
                  ["selected_places", "Wybrane miejsca"],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className={eventStyles.radio}>
                  <input
                    type="radio"
                    name="scope"
                    value={value}
                    checked={scope === value}
                    onChange={() => setScope(value)}
                  />
                  {label}
                </label>
              ))}
            </div>
            {scope === "selected_places" ? (
              <p className={styles.help}>
                Miejsca wybierzesz po zapisaniu szkicu, przyciskiem „Miejsca”.
              </p>
            ) : null}
            <p id={`${uid}-scope-rule`} className={styles.help}>
              {SCOPE_RULE}
            </p>
            <p className={styles.help}>
              <a href="#places-heading">Przejdź do miejsc kolekcji</a>
            </p>
          </fieldset>
          <fieldset className={styles.fieldset} id={`${uid}-${FIELDS.cardCategory[0]}`}>
            <legend>{FIELDS.cardCategory[1]}</legend>
            <div className={eventStyles.categoryLayout}>
              <div className={eventStyles.radios}>
                {legendaryCategories.map((value) => (
                  <label key={value} className={eventStyles.radio}>
                    <input
                      type="radio"
                      name="cardCategory"
                      value={value}
                      checked={category === value}
                      onChange={() => setCategory(value)}
                    />
                    {legendaryCategoryLabel(value)}
                  </label>
                ))}
              </div>
              <div className={eventStyles.preview}>
                <p className={styles.help}>Podgląd karty</p>
                <LegendaryCard
                  eventName={name.trim() === "" ? "Nazwa wydarzenia" : name.trim()}
                  collectionTitle={collectionTitle}
                  placeName="Miejsce wydarzenia"
                  dateLabel={start.ok ? formatEventDate(start.instant) : "Data wydarzenia"}
                  category={category}
                  headingLevel={4}
                />
              </div>
            </div>
          </fieldset>
          <Field
            id={`${uid}-${FIELDS.expectedAttendance[0]}`}
            label={FIELDS.expectedAttendance[1]}
            help="Wymagane do ogłoszenia wydarzenia."
            invalidHint={hint("expectedAttendance")}
          >
            {(aria) => (
              <select
                {...aria}
                name="expectedAttendance"
                value={attendance}
                onChange={(input) => setAttendance(input.currentTarget.value)}
              >
                <option value="">Wybierz</option>
                {EXPECTED_ATTENDANCES.map((value) => (
                  <option key={value} value={value}>
                    {EXPECTED_ATTENDANCE_LABELS[value]}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {attendanceNeedsContact(expected) ? (
            <p className={styles.notice} role="note">
              {expected === "100_500" ? CONTACT_REASON["100_500"] : CONTACT_REASON.over_500} napisz
              do nas na adres <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> najpóźniej 7
              dni przed startem.
            </p>
          ) : null}
        </>
      )}
      <div className={styles.actions}>
        <button
          type="submit"
          className={`button button--primary ${styles.pending}`}
          aria-disabled={pending || busy}
        >
          {pending || busy
            ? SAVE_PENDING_LABEL
            : event === undefined
              ? "Zapisz szkic"
              : "Zapisz zmiany"}
        </button>
        <button type="button" className="button button--outline" onClick={onCancel}>
          Anuluj
        </button>
      </div>
    </form>
  );
}

// The hint of a time field: why a value that cannot be read is refused, else the rule of the field.
function timeHint(time: ReturnType<typeof inputToInstant>, rule: string) {
  if (!time.ok && time.reason === "nonexistent") {
    return "Tej godziny nie ma z powodu zmiany czasu. Wybierz inną.";
  }

  return !time.ok && time.reason === "empty" ? "Wpisz datę i godzinę." : rule;
}

// The hints of the fields have one source, `fieldHints` (the same text whether the refusal comes
// from this form or from the answer of the server), and the limits in them come from the domain.
const hintOf = (field: keyof typeof FIELDS) => fieldHints[field] ?? "";
