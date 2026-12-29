import { describe, expect, it } from "vitest";

import { leavesDocument, reopensDocument } from "@/app/shell/leaving";

const here = { origin: "https://krajozbior.test", pathname: "/places/1", search: "?from=a" };
const plain = {
  button: 0,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  defaultPrevented: false,
};
const link = (href: string, target = "", download = "") => ({ href, target, download });

describe("leavesDocument", () => {
  it("counts a plain link to another page, also of another site", () => {
    for (const href of [
      "https://krajozbior.test/o-krajozbiorze",
      "https://krajozbior.test/places/1",
      "https://example.org/zdjecie",
    ]) {
      expect(leavesDocument(link(href), plain, here), href).toBe(true);
    }
    expect(leavesDocument(link("https://example.org/", "_self"), plain, here)).toBe(true);
  });

  it("does not count a link inside the page, a letter, a new tab or a file", () => {
    for (const target of [
      link("https://krajozbior.test/places/1?from=a#zrodla"),
      link("mailto:kontakt@krajozbior.test"),
      link("http://"),
      link("https://example.org/", "_blank"),
      link("https://example.org/", "", "plik.pdf"),
    ]) {
      expect(leavesDocument(target, plain, here), target.href).toBe(false);
    }
  });

  it("does not count a click taken over by the application or made with a key", () => {
    for (const change of [
      { defaultPrevented: true },
      { button: 1 },
      { metaKey: true },
      { ctrlKey: true },
      { shiftKey: true },
      { altKey: true },
    ]) {
      expect(
        leavesDocument(link("https://krajozbior.test/"), { ...plain, ...change }, here),
        JSON.stringify(change),
      ).toBe(false);
    }
  });
});

describe("reopensDocument", () => {
  const event = {
    cancelable: true,
    userInitiated: false,
    navigationType: "replace",
    destination: { url: "https://krajozbior.test/places/1?from=a", sameDocument: false },
  };

  it("recognises the current page opened anew by a script", () => {
    expect(reopensDocument(event, here)).toBe(true);
    expect(reopensDocument({ ...event, navigationType: "push" }, here)).toBe(true);
  });

  it("lets every other navigation through", () => {
    for (const change of [
      { cancelable: false },
      { userInitiated: true },
      { navigationType: "reload" },
      { navigationType: "traverse" },
      { destination: { ...event.destination, sameDocument: true } },
      { destination: { url: "https://krajozbior.test/places/1", sameDocument: false } },
      { destination: { url: "https://krajozbior.test/zrodla", sameDocument: false } },
      { destination: { url: "", sameDocument: false } },
    ]) {
      expect(reopensDocument({ ...event, ...change }, here), JSON.stringify(change)).toBe(false);
    }
  });
});
