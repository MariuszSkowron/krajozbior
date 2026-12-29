import { describe, expect, it } from "vitest";

import { splitByKind } from "@/features/catalog/domain/split-by-kind";

describe("splitByKind", () => {
  it("splits lands from theme collections and keeps the order in each part", () => {
    const list = [
      { title: "A", kind: "land" as const },
      { title: "B", kind: "theme" as const },
      { title: "C", kind: "land" as const },
      { title: "D", kind: "theme" as const },
    ];

    const { lands, themes } = splitByKind(list);

    expect(lands.map((c) => c.title)).toEqual(["A", "C"]);
    expect(themes.map((c) => c.title)).toEqual(["B", "D"]);
  });

  it("gives two empty parts for an empty list", () => {
    expect(splitByKind([])).toEqual({ lands: [], themes: [] });
  });
});
