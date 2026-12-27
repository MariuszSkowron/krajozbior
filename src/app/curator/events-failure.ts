// What the panel tells a curator when a request about an event fails (spec E6, 5.4, D-71: as few
// words as the sense allows). The API answers with a status and a small JSON body
// (src/features/events/http/events-http.ts); this turns both into Polish text. The statuses that
// mean the same as for a collection (sign-in, rights, limits) come from `describeFailure`.

import { polishPlural } from "@/features/catalog/domain/place-count";
import { MAX_EVENT_PLACES } from "@/features/events/domain/limits";

import { describeFailure, type Failure } from "./failure-message";

type Body = Readonly<{
  error?: unknown;
  reason?: unknown;
  fields?: unknown;
  places?: unknown;
}>;

const NAMES_SHOWN = 5;

function names(body: Body): string {
  const all = Array.isArray(body.places)
    ? body.places.filter((name): name is string => typeof name === "string")
    : [];
  const shown = all.slice(0, NAMES_SHOWN).join(", ");

  const rest = all.length - NAMES_SHOWN;

  return rest > 0
    ? `${shown} i jeszcze ${rest} ${polishPlural(rest, "miejsce", "miejsca", "miejsc")}`
    : shown;
}

const REASONS: Readonly<Record<string, string>> = {
  events_disabled: "Ogłaszanie wydarzeń jest wyłączone. Szkic zostaje zapisany.",
  overlapping_event: "W tym czasie kolekcja ma już ogłoszone wydarzenie.",
  event_started: "Wydarzenie już trwa. Możesz tylko przedłużyć jego koniec albo je odwołać.",
  event_not_draft: "Ogłoszone wydarzenie możesz tylko odwołać.",
  draft_started: "Początek szkicu już minął. Szkic możesz tylko usunąć.",
  event_ended: "Wydarzenie już się skończyło.",
  event_cancelled: "Wydarzenie jest odwołane. Odwołania nie cofniesz.",
  starts_in_past: "Początek musi być w przyszłości.",
  collection_not_published: "Najpierw opublikuj kolekcję.",
  scope_empty: "Wydarzenie musi mieć co najmniej jedno miejsce. Wybierz miejsca.",
  scope_not_selected: "To wydarzenie obejmuje wszystkie miejsca kolekcji.",
  not_announced: "Odwołać można tylko ogłoszone wydarzenie.",
};

// The names of the fields of the event differ from the names of the same fields of a place
// (`name`, `description`): the summary of errors takes its hints by name, so they are renamed.
const FIELD_NAMES: Readonly<Record<string, string>> = {
  name: "eventName",
  description: "eventDescription",
};

export function describeEventFailure(status: number, body: Body): Failure {
  const failure = (message: string, fields: readonly string[] = [], stale = false): Failure => ({
    message,
    fields,
    stale,
  });

  if (status === 400 && body.error === "too_many_places") {
    return failure(`Wydarzenie może mieć najwyżej ${MAX_EVENT_PLACES} miejsc.`);
  }

  if (status !== 409 || typeof body.reason !== "string") {
    const described = describeFailure(status, body, "collection");

    return { ...described, fields: described.fields.map((name) => FIELD_NAMES[name] ?? name) };
  }

  switch (body.reason) {
    case "version_conflict":
      return failure("Ktoś zmienił to wydarzenie. Odśwież stronę.", [], true);
    case "event_state_changed":
      return failure("Stan wydarzenia się zmienił. Odśwież stronę.", [], true);
    case "already_announced":
      return failure("To wydarzenie jest już ogłoszone. Odśwież stronę.", [], true);
    case "place_not_in_collection":
      return failure("Któregoś miejsca nie ma już w kolekcji. Odśwież stronę.", [], true);
    case "place_excluded":
      return failure(`Te miejsca nie dają kart: ${names(body)}. Odznacz je i zapisz jeszcze raz.`);
    default:
      return failure(REASONS[body.reason] ?? "Nie udało się zapisać. Spróbuj ponownie za chwilę.");
  }
}

/**
 * "Ogłoś" is pressed outside the form, so its refusal names the field a draft may leave empty. Both
 * sentences also fit a number that is chosen but not saved yet; the second one stands at the field,
 * because the summary may be out of the window.
 */
export function describeAnnounceFailure(status: number, body: Body): Failure {
  const described = describeEventFailure(status, body);

  return described.fields.includes("expectedAttendance")
    ? {
        ...described,
        message: "Zapisz liczbę uczestników, zanim ogłosisz wydarzenie.",
        hints: { expectedAttendance: "Wybierz przedział i zapisz zmiany." },
      }
    : described;
}
