import { describe, expect, it } from "vitest";

import { dailyDiscover } from "@/features/catalog/domain/daily-discover";

const made = (kind: "land" | "theme", count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `${kind}-${index}`,
    slug: `${kind}-${index}`,
    kind,
  }));

const lands = made("land", 20);
const themes = made("theme", 10);
const all = [...lands, ...themes];
const DAY = "2027-01-01";

const kinds = (items: readonly { kind: string }[]) => items.map(({ kind }) => kind[0]).join("");
const slugs = (items: readonly { slug: string }[]) => items.map(({ slug }) => slug);

describe("dailyDiscover", () => {
  it("shows eight lands and four themes, two lands and one theme in turn", () => {
    const { shown } = dailyDiscover(all, new Set(), DAY);

    expect(kinds(shown)).toBe("lltlltlltllt");
    expect(new Set(slugs(shown)).size).toBe(12);
  });

  it("is the same all day for everyone, whatever the order of the input", () => {
    const first = dailyDiscover(all, new Set(), DAY).shown;

    expect(dailyDiscover([...all].reverse(), new Set(), DAY).shown).toEqual(first);
  });

  it("is a different set the next day", () => {
    const today = slugs(dailyDiscover(all, new Set(), DAY).shown).sort();
    const tomorrow = slugs(dailyDiscover(all, new Set(), "2027-01-02").shown).sort();

    expect(tomorrow).not.toEqual(today);
  });

  it.each([
    ["no themes", lands, 12, 0],
    ["no lands", themes, 0, 10],
    ["two themes", [...lands, ...made("theme", 2)], 10, 2],
    ["three lands", [...made("land", 3), ...themes], 3, 9],
    ["a small catalog", [...made("land", 2), ...made("theme", 1)], 2, 1],
    ["an empty catalog", [], 0, 0],
  ])("fills the places with the other kind: %s", (_, input, landCount, themeCount) => {
    const { shown } = dailyDiscover(input, new Set(), DAY);

    expect(shown.filter(({ kind }) => kind === "land")).toHaveLength(landCount);
    expect(shown.filter(({ kind }) => kind === "theme")).toHaveLength(themeCount);
  });

  it("leaves out the collections shown as new, and keeps them out of the rest", () => {
    const asNew = new Set(["land-0", "theme-0"]);
    const { shown, rest } = dailyDiscover(all, asNew, DAY);
    const every = slugs([...shown, ...rest]);

    expect(every).not.toContain("land-0");
    expect(every).not.toContain("theme-0");
    expect(every).toHaveLength(all.length - 2);
    expect(new Set(every).size).toBe(every.length);
  });

  it("lets the button pick from all when too few others are left", () => {
    const few = all.slice(0, 13);
    const asNew = new Set(["land-0", "land-1"]);
    const { shown, rest } = dailyDiscover(few, asNew, DAY);

    expect(shown).toHaveLength(11);
    expect(slugs(rest).sort()).toEqual(["land-0", "land-1"]);
  });

  it("keeps the whole list when every collection is shown as new", () => {
    const two = all.slice(0, 2);
    const { shown, rest } = dailyDiscover(two, new Set(slugs(two)), DAY);

    expect(shown).toHaveLength(2);
    expect(rest).toHaveLength(0);
  });
});
