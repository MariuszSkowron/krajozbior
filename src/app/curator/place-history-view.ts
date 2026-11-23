import type {
  PlaceChangeSource,
  PlaceHistoryEntry,
} from "@/features/catalog/application/catalog-types";
import { ACCESS_RESTRICTION_LABELS } from "@/features/catalog/domain/place-access-notice";
import { isAccessRestriction } from "@/features/catalog/domain/place";

import { formatCoordinate } from "./place-coordinates";

// Texts of the screen "Historia zmian" (E1-S10): one place for the labels of fields and sources,
// the Polish date and the text of a value, so the page only lays them out.

// The order and the names of the fields are those of the editor form.
const FIELDS = [
  ["name", "Nazwa"],
  ["description", "Opis"],
  ["address", "Adres"],
  ["access_info", "Dostęp"],
  ["access_restriction", "Wejście na teren"],
  ["latitude", "Szerokość geograficzna"],
  ["longitude", "Długość geograficzna"],
  ["visit_radius_m", "Promień potwierdzania wizyty (m)"],
] as const;

export const SOURCE_LABELS: Readonly<Record<PlaceChangeSource, string>> = {
  editor: "w edytorze",
  import: "z pliku kolekcji",
  report: "z przyjętej poprawki",
  restore: "przywrócenie",
  system: "automatycznie",
};

export const KIND_LABELS: Readonly<Record<PlaceHistoryEntry["kind"], string>> = {
  create: "Utworzono miejsce",
  update: "Zmieniono miejsce",
};

/** A longer text is cut at this many characters and the whole of it goes under "Pokaż całość". */
export const PREVIEW_LENGTH = 200;

export const EMPTY_VALUE = "brak wartości";

/** The text of one stored value of a field: an empty one is named, numbers and kinds as the form. */
export function valueText(field: string, value: unknown): string {
  if (value === null || value === undefined || value === "") {
    return EMPTY_VALUE;
  }

  if ((field === "latitude" || field === "longitude") && typeof value === "number") {
    return formatCoordinate(value);
  }

  if (field === "visit_radius_m" && typeof value === "number") {
    return `${value} m`;
  }

  if (field === "access_restriction" && isAccessRestriction(value)) {
    return ACCESS_RESTRICTION_LABELS[value];
  }

  return typeof value === "string" ? value : String(value);
}

/** The first `PREVIEW_LENGTH` characters (whole characters, not halves of a pair) and whether text was cut. */
export function preview(text: string): { short: string; truncated: boolean } {
  const characters = Array.from(text);

  return characters.length <= PREVIEW_LENGTH
    ? { short: text, truncated: false }
    : { short: `${characters.slice(0, PREVIEW_LENGTH).join("")}…`, truncated: true };
}

export type ChangeLine = Readonly<{
  field: string;
  label: string;
  /** `null` in an entry of creation: there was nothing before. */
  before: string | null;
  after: string;
}>;

/** The changed fields of an entry in the order of the form; a field the screen does not know is left out. */
export function changeLines(entry: Pick<PlaceHistoryEntry, "kind" | "changes">): ChangeLine[] {
  return FIELDS.flatMap(([field, label]) => {
    const change = entry.changes[field];

    return change === undefined
      ? []
      : [
          {
            field,
            label,
            before: entry.kind === "create" ? null : valueText(field, change.before),
            after: valueText(field, change.after),
          },
        ];
  });
}

const parts = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "Europe/Warsaw",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** "12 marca 2027, 14:05" in Polish time. */
export function formatHistoryTime(date: Date): string {
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.formatToParts(date).find((part) => part.type === type)!.value;

  return `${read("day")} ${read("month")} ${read("year")}, ${read("hour")}:${read("minute")}`;
}

/** The sentence under the list: the period of the history and, when it is known, the start of it. */
export const RETENTION_NOTE = "Historia obejmuje zmiany z ostatnich 24 miesięcy.";
