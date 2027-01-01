import { afterEach, describe, expect, it, vi } from "vitest";

import type { CatalogDeps } from "@/features/catalog/application/catalog-types";
import { createSearchGate } from "@/features/catalog/application/search-gate";
import {
  SUGGESTION_WAIT_MS,
  createSuggestSearchPhrase,
} from "@/features/catalog/application/search-suggestion";
import type { SuggestionEntry } from "@/features/catalog/domain/search-suggestion";

const ENTRIES: readonly SuggestionEntry[] = [
  { texts: ["Ratusz", "Sandomierz"], regions: ["swietokrzyskie"] },
];

function depsReading(read: () => Promise<readonly SuggestionEntry[]>): CatalogDeps {
  return {
    withGuestContext: (work: (tx: unknown) => Promise<unknown>) => work({}),
    withUserContext: () => {
      throw new Error("the suggestion must not use the user context");
    },
    repository: {
      listSearchSuggestionEntries: read,
      isSearchTimeout: (error: unknown) => error instanceof Error && error.message === "timeout",
    },
  } as unknown as CatalogDeps;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("suggestSearchPhrase", () => {
  it("reads the list once for a hundred phrases in five minutes, then again", async () => {
    let now = 0;
    const read = vi.fn(async () => ENTRIES);
    const suggest = createSuggestSearchPhrase({ now: () => now });
    const deps = depsReading(read);
    const report = vi.fn();

    const answers = await Promise.all(
      Array.from({ length: 100 }, () => suggest("Sandomeirz", undefined, deps, report)),
    );

    now = 5 * 60 * 1000 - 1;
    answers.push(await suggest("Sandomeirz", "swietokrzyskie", deps, report));

    expect(new Set(answers)).toEqual(new Set(["Sandomierz"]));
    expect(read).toHaveBeenCalledTimes(1);

    now += 1;
    await suggest("Sandomeirz", undefined, deps, report);

    expect(read).toHaveBeenCalledTimes(2);
    expect(report).not.toHaveBeenCalled();
  });

  it("does not read the list for a phrase that cannot get a suggestion", async () => {
    const read = vi.fn(async () => ENTRIES);
    const suggest = createSuggestSearchPhrase({ now: () => 0 });

    expect(await suggest("a", undefined, depsReading(read), vi.fn())).toBeNull();
    expect(await suggest("a b c d e f", undefined, depsReading(read), vi.fn())).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it("gives up after 500 ms, and the next call gets the list read in the background", async () => {
    vi.useFakeTimers();

    let finish: (entries: readonly SuggestionEntry[]) => void = () => {};
    const read = vi.fn(
      () =>
        new Promise<readonly SuggestionEntry[]>((resolve) => {
          finish = resolve;
        }),
    );
    const suggest = createSuggestSearchPhrase({ now: () => 0 });
    const deps = depsReading(read);
    const first = suggest("Sandomeirz", undefined, deps, vi.fn());

    await vi.advanceTimersByTimeAsync(SUGGESTION_WAIT_MS);
    expect(await first).toBeNull();

    finish(ENTRIES);

    expect(await suggest("Sandomeirz", undefined, deps, vi.fn())).toBe("Sandomierz");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("reports an error that comes after the answer, keeps nothing and reads again", async () => {
    vi.useFakeTimers();

    let fail: (error: Error) => void = () => {};
    const read = vi
      .fn<() => Promise<readonly SuggestionEntry[]>>()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            fail = reject;
          }),
      )
      .mockResolvedValue(ENTRIES);
    const suggest = createSuggestSearchPhrase({ now: () => 0 });
    const deps = depsReading(read);
    const report = vi.fn();
    const first = suggest("Sandomeirz", undefined, deps, report);

    await vi.advanceTimersByTimeAsync(SUGGESTION_WAIT_MS);
    expect(await first).toBeNull();

    const failure = new Error("connection lost");

    fail(failure);
    await vi.advanceTimersByTimeAsync(0);

    expect(report).toHaveBeenCalledExactlyOnceWith(failure);
    expect(await suggest("Sandomeirz", undefined, deps, report)).toBe("Sandomierz");
  });

  it("does not report the time limit of the database", async () => {
    const suggest = createSuggestSearchPhrase({ now: () => 0 });
    const report = vi.fn();
    const deps = depsReading(async () => {
      throw new Error("timeout");
    });

    expect(await suggest("Sandomeirz", undefined, deps, report)).toBeNull();
    expect(report).not.toHaveBeenCalled();
  });

  it("gives no suggestion while the queue is busy, and reads once a place is free", async () => {
    const gate = createSearchGate(1, 0);
    let free: () => void = () => {};
    const busy = gate.run(
      () =>
        new Promise<void>((resolve) => {
          free = resolve;
        }),
    );
    const read = vi.fn(async () => ENTRIES);
    const suggest = createSuggestSearchPhrase({ now: () => 0, gate });
    const report = vi.fn();

    expect(await suggest("Sandomeirz", undefined, depsReading(read), report)).toBeNull();
    expect(read).not.toHaveBeenCalled();
    // A busy queue is no failure of the application: nothing for the log and its alarm.
    expect(report).not.toHaveBeenCalled();

    free();
    await busy;

    expect(await suggest("Sandomeirz", undefined, depsReading(read), report)).toBe("Sandomierz");
  });
});
