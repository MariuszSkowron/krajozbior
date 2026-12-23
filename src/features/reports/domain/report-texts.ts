import { polishPlural } from "@/features/catalog/domain/place-count";

import { DAILY_REPORT_LIMIT, OPEN_REPORTS_PER_AUTHOR_LIMIT } from "./limits";
import { REJECT_REASON_LABELS, type RejectReason, type ReportStatus } from "./report";

// Words the explorer reads about reports of a problem with a place (P4b, PR B): the form, the
// answers of the route and the state in "Moje zgłoszenia". Forms of address are neutral in gender.

/** Above the send button: said BEFORE sending (RODO art. 13; D-62 point 2). */
export function formatCuratorSeesNotice(signature: string | null | undefined): string {
  // `undefined`: the profile could not be read, so the signature is not known.
  if (signature === undefined) {
    return "Kurator zobaczy Twój podpis z ustawień, ale nie adres e-mail.";
  }

  return signature === null
    ? "Kurator zobaczy podpis „Odkrywca”, ale nie adres e-mail."
    : `Kurator zobaczy Twój podpis „${signature}”, ale nie adres e-mail.`;
}

export const OWN_ORGANIZATION_NOTICE = "Prowadzisz to miejsce — popraw je w edytorze.";

export const MESSAGE_REQUIRED_ERROR = "Opisz problem w kilku słowach.";

/** "1 zgłoszenie", "3 zgłoszenia", "10 zgłoszeń". */
export function formatReportCount(count: number): string {
  return `${count} ${polishPlural(count, "zgłoszenie", "zgłoszenia", "zgłoszeń")}`;
}

// The limit is a rolling 24 hours (the migration counts the reports of the last 24 hours), not a
// calendar day, so "jutro" would be untrue for some authors.
export const DAILY_LIMIT_MESSAGE = `W ciągu ostatniej doby wysłano z Twojego konta ${formatReportCount(DAILY_REPORT_LIMIT)}. Kolejne wyślesz najpóźniej za 24 godziny.`;
export const BURST_LIMIT_MESSAGE = "Za dużo zgłoszeń. Spróbuj za chwilę.";
export const OPEN_LIMIT_MESSAGE = `Masz już ${formatReportCount(OPEN_REPORTS_PER_AUTHOR_LIMIT)} czekających na kuratora. Nowe wyślesz, gdy kurator odpowie na część z nich.`;
export const PLACE_QUEUE_FULL_MESSAGE =
  "To miejsce ma już wiele zgłoszeń czekających na kuratora. Spróbuj ponownie później.";
export const DUPLICATE_OPEN_MESSAGE =
  "Twoje zgłoszenie tego rodzaju już czeka na kuratora. Znajdziesz je w „Moich zgłoszeniach”.";

export const CATEGORY_REQUIRED_ERROR = "Wybierz rodzaj problemu.";
// Only for a description that fits the limit and still is refused: it holds control characters.
export const MESSAGE_INVALID_ERROR =
  "Opis zawiera niewidoczne znaki skopiowane razem z tekstem. Usuń je i spróbuj ponownie.";

function formatCharacters(count: number): string {
  return `${count} ${polishPlural(count, "znak", "znaki", "znaków")}`;
}

/** The counter and the screen reader over the limit: "Za długi o 140 znaków". */
export function formatCounterOver(over: number): string {
  return `Za długi o ${formatCharacters(over)}`;
}

/** The error after sending a description over the limit. */
export function formatMessageTooLong(over: number): string {
  return `Opis jest za długi o ${formatCharacters(over)}. Skróć go.`;
}

export const SENT_BACK_TO_PLACE = "Wróć do miejsca";
export const OPEN_MY_REPORTS = "Otwórz „Moje zgłoszenia”";
export const MY_REPORTS_EMPTY_LINK = "Zobacz kolekcje";
/** On the place page, by the link to a report of a problem: how it differs from "Zgłoś naruszenie". */
export const REPORT_PROBLEM_HINT = "Coś się nie zgadza? Napisz do kuratora.";
export const REPORT_CONTENT_HINT = "Masz zastrzeżenia do tej treści? Napisz do nas, sprawdzimy.";
export const SUBMIT_UNAVAILABLE_MESSAGE =
  "Nie udało się wysłać zgłoszenia. Spróbuj ponownie za chwilę.";

export const LINK_REPORT_PROBLEM = "Zgłoś problem z miejscem";
export const MESSAGE_LABEL = "Opisz, co się nie zgadza";
export const REPORT_FORM_HEADING = "Zgłoś problem z miejscem";
export const CANCEL_LABEL = "Anuluj";
export const MESSAGE_HINT = "Na przykład: brama zamknięta, na tablicy przy wejściu inne godziny.";
export const MESSAGE_REQUIRED_HINT = "Przy tym rodzaju problemu opis jest obowiązkowy.";
export const SUBMIT_LABEL = "Wyślij zgłoszenie";

/** On the sign-in screen, when the person came from "Zgłoś problem z miejscem". */
export const REPORT_LOGIN_NOTE =
  "Zgłoszenie wyślesz po zalogowaniu. Odpowiedź kuratora znajdziesz w Profilu.";

const REPORT_FORM_PATH =
  /^\/places\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/report(\?kolekcja=[a-z0-9]+(-[a-z0-9]+)*)?$/i;

/**
 * True only for the report form of a place: the exact path, alone or with the collection the place
 * was opened from (`?kolekcja=`, see place-context.ts). Any other query or a hash does not count.
 */
export function isReportFormPath(returnTo: string | null | undefined): boolean {
  return typeof returnTo === "string" && REPORT_FORM_PATH.test(returnTo);
}

export const MY_REPORTS_TITLE = "Moje zgłoszenia";
export const MY_REPORTS_EMPTY = "Nie masz jeszcze zgłoszeń. Problem zgłosisz na stronie miejsca.";
export const DISAGREE_PROMPT = "Nie zgadzasz się?";
export const DISAGREE_LINK = "Napisz do nas";

/** What a failed send says, by the answer of the route; the route's own sentence wins when it has one. */
export function formatSubmitFailure(status: number, message: unknown, error?: unknown): string {
  if ((status === 409 || status === 429) && typeof message === "string" && message !== "") {
    return message;
  }

  switch (status) {
    case 401:
      return "Zaloguj się ponownie, żeby wysłać zgłoszenie.";
    case 403:
      // Only this refusal is about the place; the others (e.g. a foreign origin) are a failure.
      return error === "own_organization" ? OWN_ORGANIZATION_NOTICE : SUBMIT_UNAVAILABLE_MESSAGE;
    case 404:
      return "Nie znaleziono tego miejsca.";
    case 413:
    case 422:
      return "Popraw opis i spróbuj ponownie.";
    default:
      return SUBMIT_UNAVAILABLE_MESSAGE;
  }
}

/** After sending: the organization that will look at the report. */
export function formatSubmitted(organizationName: string): string {
  return `Dziękujemy. Zgłoszenie trafiło do kuratora (${organizationName}). Decyzję zobaczysz w „Moich zgłoszeniach”.`;
}

/** The counter read to a screen reader near the limit: "Został 1 znak.", "Zostały 2 znaki.", "Zostało 5 znaków." */
export function formatCharactersLeft(left: number): string {
  return `${polishPlural(left, "Został", "Zostały", "Zostało")} ${left} ${polishPlural(left, "znak", "znaki", "znaków")}.`;
}

/** The state of a report as its author reads it. */
export function formatMyReportState(status: ReportStatus): string {
  switch (status) {
    case "open":
      return "Czeka na kuratora";
    case "accepted":
      return "Przyjęte — dziękujemy";
    case "rejected":
      return "Odrzucone";
  }
}

/** The line under a rejected report; empty for the other states. */
export function formatRejectReason(reason: RejectReason | null): string | null {
  return reason === null ? null : `Powód: ${REJECT_REASON_LABELS[reason]}`;
}

/** The sentence about a place that was removed after the report was sent. */
export function formatPlaceName(name: string, deleted: boolean): string {
  return deleted ? `${name} (miejsce usunięte)` : name;
}
