const format = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "Europe/Warsaw",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/**
 * The date on a card: the moment the card was given, in Polish time ("16.05.2026, 22:40"). The
 * text is made on the server, so the page and the browser never disagree about it.
 */
export function formatCardDate(grantedAt: Date): string {
  if (Number.isNaN(grantedAt.getTime())) {
    throw new RangeError("A card date must be a valid date");
  }

  return format.format(grantedAt);
}
