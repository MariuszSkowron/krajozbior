// What the panel tells a curator when a request to /api/curator/** fails. The
// API answers with a status and a small JSON body (src/features/catalog/http);
// this turns both into Polish text. No rule of who may do what lives here.

import {
  EVENT_DESCRIPTION_MAX_LENGTH,
  EVENT_NAME_MAX_LENGTH,
  EVENT_NAME_MIN_LENGTH,
} from "@/features/events/domain/event-input";
import { EVENT_MAX_DURATION_MS, EVENT_MIN_DURATION_MS } from "@/features/events/domain/limits";
import {
  COLLECTION_SUMMARY_MAX_LENGTH,
  COLLECTION_TITLE_MAX_LENGTH,
} from "@/features/catalog/domain/collection";
import {
  MAX_COLLECTIONS_PER_LIST,
  MAX_PLACES_PER_COLLECTION,
} from "@/features/catalog/domain/limits";
import {
  PLACE_ACCESS_MAX_LENGTH,
  PLACE_ADDRESS_MAX_LENGTH,
  PLACE_DESCRIPTION_MAX_LENGTH,
  PLACE_NAME_MAX_LENGTH,
  VISIT_RADIUS_MAX_M,
  VISIT_RADIUS_MIN_M,
} from "@/features/catalog/domain/place";
import {
  UNAVAILABLE_MESSAGE_MAX_LENGTH,
  UNAVAILABLE_MESSAGE_MIN_LENGTH,
} from "@/features/catalog/domain/place-availability";
import {
  HIDDEN_CHARACTERS_MESSAGE,
  hasForbiddenCharacter,
  visibleLength,
} from "@/lib/text/forbidden-characters";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export type Subject = "collection" | "place";

export type Failure = Readonly<{
  message: string;
  /** Names of the form fields the server refused (empty when none). */
  fields: readonly string[];
  /** The row changed under the curator: the screen offers to reload it. */
  stale: boolean;
  /** Hints chosen for the value sent (a hidden character gets its own sentence), by field name. */
  hints?: Readonly<Record<string, string>>;
}>;

/** What a field refused for a hidden character says: the real cause, no word about length. */
export const HIDDEN_FIELD_HINT = HIDDEN_CHARACTERS_MESSAGE;

type Body = Readonly<{ error?: unknown; reason?: unknown; fields?: unknown }>;

const TERMS_REQUIRED_MESSAGE =
  "Najpierw zaakceptuj regulamin. Odśwież stronę, a zobaczysz ekran „Zanim zaczniesz”.";

const FALLBACK = "Nie udało się zapisać. Spróbuj ponownie za chwilę.";

function fieldNames(body: Body): readonly string[] {
  return Array.isArray(body.fields)
    ? body.fields.filter((field): field is string => typeof field === "string")
    : [];
}

export function describeFailure(status: number, body: Body, subject: Subject): Failure {
  const failure = (message: string, fields: readonly string[] = [], stale = false): Failure => ({
    message,
    fields,
    stale,
  });

  switch (status) {
    case 400:
      return failure("Popraw zaznaczone pola i zapisz jeszcze raz.", fieldNames(body));
    case 401:
      return failure("Zaloguj się ponownie.");
    case 403:
      return body.error === "terms_required"
        ? failure(TERMS_REQUIRED_MESSAGE)
        : failure("Nie masz uprawnień do tej zmiany.");
    case 404:
      return failure("Nie znaleziono. Mogło zostać usunięte. Odśwież stronę.");
    case 413:
      return failure("Tekst jest za długi. Skróć go.");
    case 429:
      return failure("Za dużo zapisów. Spróbuj za chwilę.");
    case 409:
      switch (body.reason) {
        case "stale_version":
          return failure(
            subject === "collection"
              ? "Ktoś zmienił tę kolekcję. Odśwież stronę."
              : "Ktoś zmienił to miejsce. Odśwież stronę.",
            [],
            true,
          );
        case "was_published":
          return failure(
            "Kolekcji, która była opublikowana, nie można usunąć. Wycofaj jej publikację.",
          );
        case "last_place_of_published_collection":
          return failure(
            "To ostatnie miejsce opublikowanej kolekcji. Najpierw wycofaj publikację.",
          );
        case "already_in_collection":
          return failure("To miejsce jest już w kolekcji.");
        case "too_many_places":
          return failure(
            `Kolekcja ma już ${MAX_PLACES_PER_COLLECTION} miejsc. Usuń któreś, żeby dodać nowe.`,
          );
        case "too_many_collections":
          return failure(
            `Organizacja ma już ${MAX_COLLECTIONS_PER_LIST} kolekcji. Kolejnej nie utworzysz.`,
          );
        default:
          return failure(FALLBACK);
      }
    case 422:
      switch (body.reason) {
        case "no_places":
          return failure("Dodaj do kolekcji co najmniej jedno miejsce, zanim ją opublikujesz.");
        case "cover_not_allowed":
          return failure(
            "Tego zdjęcia nie można już ustawić jako okładki. Odśwież stronę.",
            [],
            true,
          );
        default:
          return failure("Stan kolekcji już się zmienił. Odśwież stronę.", [], true);
      }
    default:
      return failure(FALLBACK);
  }
}

// Hints shown next to a refused field: how to correct it.
export const fieldHints: Readonly<Record<string, string>> = {
  title: `Wpisz nazwę kolekcji (do ${COLLECTION_TITLE_MAX_LENGTH} znaków).`,
  summary: `Opis może mieć najwyżej ${COLLECTION_SUMMARY_MAX_LENGTH} znaków.`,
  region: "Wybierz województwo.",
  name: `Wpisz nazwę miejsca (do ${PLACE_NAME_MAX_LENGTH} znaków).`,
  description: `Opis może mieć najwyżej ${PLACE_DESCRIPTION_MAX_LENGTH} znaków.`,
  address: `Adres może mieć najwyżej ${PLACE_ADDRESS_MAX_LENGTH} znaków.`,
  accessInfo: `Informacja o dostępie może mieć najwyżej ${PLACE_ACCESS_MAX_LENGTH} znaków.`,
  accessRestriction: "Wybierz jedną z opcji z listy.",
  eventExclusion: "Wybierz jedną z opcji z listy.",
  eventName: `Wpisz nazwę wydarzenia (od ${EVENT_NAME_MIN_LENGTH} do ${EVENT_NAME_MAX_LENGTH} znaków, bez znaku „<”).`,
  eventDescription: `Opis może mieć najwyżej ${EVENT_DESCRIPTION_MAX_LENGTH} znaków, bez znaku „<”.`,
  startsAt: "Początek: w przyszłości, najpóźniej za rok.",
  endsAt: `Koniec: od ${EVENT_MIN_DURATION_MS / HOUR_MS} godziny do ${EVENT_MAX_DURATION_MS / DAY_MS} dni po początku.`,
  scope: "Wybierz zakres.",
  cardCategory: "Wybierz kategorię karty.",
  expectedAttendance: "Wybierz przedział z listy.",
  unavailableUntil: "Wybierz datę: dzisiejszą albo późniejszą, najwyżej za rok.",
  unavailableReason: "Wybierz powód z listy.",
  unavailableMessage: `Komunikat musi mieć od ${UNAVAILABLE_MESSAGE_MIN_LENGTH} do ${UNAVAILABLE_MESSAGE_MAX_LENGTH} znaków, bez linków i adresów e-mail.`,
  latitude: "Podaj szerokość geograficzną od −90 do 90, na przykład 54,0928.",
  longitude: "Podaj długość geograficzną od −180 do 180, na przykład 18,7919.",
  visitRadiusM: `Promień: liczba całkowita od ${VISIT_RADIUS_MIN_M} do ${VISIT_RADIUS_MAX_M} m.`,
};

// The text fields that refuse hidden characters; `true` where a line break is allowed.
const TEXT_FIELDS: Readonly<Record<string, boolean>> = {
  title: false,
  name: false,
  summary: true,
  description: true,
  address: true,
  accessInfo: true,
  unavailableMessage: true,
};

/**
 * The hint of a refused field. The sentence about hidden characters is added only when the value
 * sent last holds one (or is made only of invisible characters), not for an empty or too long text.
 * `sent` holds what the form sent, by field name.
 */
export function fieldHint(
  name: string,
  sent: Readonly<Record<string, string>> | null,
): string | undefined {
  const hint = fieldHints[name];
  const multiline = TEXT_FIELDS[name];
  const value = sent?.[name];

  if (hint === undefined || multiline === undefined || value === undefined) {
    return hint;
  }

  const text = value.replace(/\r\n?/g, "\n").trim();
  const hidden =
    hasForbiddenCharacter(text, multiline, true) || (text !== "" && visibleLength(text) === 0);

  return hidden ? HIDDEN_FIELD_HINT : hint;
}

/** The failure with the hints of its refused fields worked out for the values that were sent. */
export function withHints(
  failure: Failure,
  sent: Readonly<Record<string, string>> | null,
): Failure {
  const hints: Record<string, string> = {};

  for (const name of failure.fields) {
    const hint = fieldHint(name, sent);

    if (hint !== undefined) {
      hints[name] = hint;
    }
  }

  return { ...failure, hints };
}

/** Text of a number typed with a comma or a dot; anything else stays as typed. */
export function parseNumberField(text: string): number | string {
  const normalized = text.trim().replace(",", ".");

  if (normalized === "" || !/^-?\d+(\.\d+)?$/.test(normalized)) {
    return text;
  }

  return Number(normalized);
}
