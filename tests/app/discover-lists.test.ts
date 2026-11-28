import { describe, expect, it } from "vitest";

import { discoverLists } from "@/app/home/discover-lists";

const all = Array.from({ length: 10 }, (_, index) => ({ slug: `k-${index}` }));
const slugs = (list: readonly { slug: string }[]) => list.map(({ slug }) => slug);

describe("discoverLists", () => {
  it("sends each card once: the rest does not repeat the shown ones", () => {
    const { shown, rest } = discoverLists(all, new Set(), 4);

    expect(slugs(shown)).toEqual(["k-0", "k-1", "k-2", "k-3"]);
    expect(slugs(rest)).toEqual(["k-4", "k-5", "k-6", "k-7", "k-8", "k-9"]);
  });

  it("skips the collections shown as new when enough others are left", () => {
    const { shown, rest } = discoverLists(all, new Set(["k-0", "k-1"]), 4);

    expect(slugs(shown)).toEqual(["k-2", "k-3", "k-4", "k-5"]);
    expect(slugs(rest)).toEqual(["k-6", "k-7", "k-8", "k-9"]);
  });

  it("keeps the new ones in the pool when fewer than the limit are left, and never shows nothing", () => {
    const fewer = discoverLists(all, new Set(all.slice(0, 8).map(({ slug }) => slug)), 4);

    expect(slugs(fewer.shown)).toEqual(["k-8", "k-9"]);
    expect(slugs(fewer.rest)).toEqual(["k-0", "k-1", "k-2", "k-3", "k-4", "k-5", "k-6", "k-7"]);

    const everything = discoverLists(all.slice(0, 2), new Set(["k-0", "k-1"]), 4);

    expect(slugs(everything.shown)).toEqual(["k-0", "k-1"]);
    expect(everything.rest).toEqual([]);
  });
});
