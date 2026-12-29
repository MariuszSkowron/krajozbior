import { describe, expect, it } from "vitest";

import { formatCardDate } from "@/features/cards/domain/card-date";
import { cardPhotoSources } from "@/features/cards/domain/card-photo";
import {
  MAX_ACTION_WINDOW_SECONDS,
  assertValidLimit,
} from "@/features/identity/domain/action-rate-limit";
import { cardOpenLimit, MAX_CARDS_LISTED } from "@/features/cards/domain/limits";
import {
  CARDS_IN_COLLECTION_TEXTS,
  STASH_TEXTS,
  sealedCardsNote,
  stashSceneLabel,
} from "@/features/cards/domain/stash-texts";
import { THUMB_WIDTH } from "@/features/media/domain/limits";

describe("formatCardDate", () => {
  it("writes the moment in Polish time, day first (the Polish format, with a time)", () => {
    // 20:40 UTC in May is 22:40 in Poland (summer time).
    expect(formatCardDate(new Date("2026-05-16T20:40:00Z"))).toBe("16.05.2026, 22:40");
    // 21:05 UTC in December is 22:05 (winter time).
    expect(formatCardDate(new Date("2026-12-06T21:05:00Z"))).toBe("06.12.2026, 22:05");
  });

  it("writes the first minute of a Polish day as 00:xx, not 24:xx", () => {
    expect(formatCardDate(new Date("2026-12-06T23:30:00Z"))).toBe("07.12.2026, 00:30");
  });

  it("refuses a date that is not valid", () => {
    expect(() => formatCardDate(new Date("nope"))).toThrow(RangeError);
  });
});

describe("cardPhotoSources", () => {
  it("offers the thumbnail and the main file for a photo wider than the thumbnail", () => {
    const sources = cardPhotoSources({ photoId: "p1", width: 1600, height: 1000 });

    expect(sources.src).toBe("/media/p/p1/main");
    expect(sources.srcSet).toBe(`/media/p/p1/w400 ${THUMB_WIDTH}w, /media/p/p1/main 1600w`);
    expect(sources.sizes).toBe("(min-width: 40rem) 18rem, 90vw");
    expect([sources.width, sources.height]).toEqual([1600, 1000]);
  });

  it("gives a photo not wider than the thumbnail one file and no choice", () => {
    const sources = cardPhotoSources({ photoId: "p2", width: THUMB_WIDTH, height: 300 });

    expect(sources.src).toBe("/media/p/p2/main");
    expect(sources.srcSet).toBeUndefined();
    expect(sources.sizes).toBeUndefined();
  });
});

describe("limits", () => {
  it("keeps the stash at 200 cards (D-25) and the open limit valid", () => {
    expect(MAX_CARDS_LISTED).toBe(200);
    expect(() => assertValidLimit(cardOpenLimit)).not.toThrow();
    expect(cardOpenLimit.windowSeconds).toBeLessThanOrEqual(MAX_ACTION_WINDOW_SECONDS);
  });
});

describe("stash texts", () => {
  it("names the group of the scene after the event", () => {
    expect(stashSceneLabel("Noc Muzeów")).toBe("Karta: Noc Muzeów");
  });

  it("counts the sealed cards in one short line and sends to the stash for the reveal", () => {
    expect(sealedCardsNote(2)).toBe("Do odsłonięcia: 2");
    expect(STASH_TEXTS.revealInStash).toBe("Odsłoń w skrytce");
    expect(CARDS_IN_COLLECTION_TEXTS.collectionHeading).toBe("Twoje karty z tej kolekcji");
  });

  it("says the limit of the list as many cards as the limit", () => {
    expect(STASH_TEXTS.truncated).toContain(String(MAX_CARDS_LISTED));
  });
});
