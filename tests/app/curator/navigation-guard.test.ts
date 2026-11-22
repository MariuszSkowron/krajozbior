import { describe, expect, it } from "vitest";

import { decideClick, type ClickInfo } from "@/app/curator/navigation-guard";

const base: ClickInfo = {
  button: 0,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  defaultPrevented: false,
  link: { href: "http://127.0.0.1:3100/curator", target: "", download: false },
  location: "http://127.0.0.1:3100/curator/collections/c1",
};

const click = (change: Partial<ClickInfo>): ClickInfo => ({ ...base, ...change });
const link = (href: string, extra: Partial<NonNullable<ClickInfo["link"]>> = {}) => ({
  href,
  target: "",
  download: false,
  ...extra,
});

describe("decideClick", () => {
  it("stops a plain click on a link inside the application and gives the path", () => {
    expect(decideClick(base)).toEqual({ intercept: true, destination: "/curator" });
    expect(
      decideClick(click({ link: link("http://127.0.0.1:3100/curator/collections/c2?a=1#x") })),
    ).toEqual({ intercept: true, destination: "/curator/collections/c2?a=1#x" });
  });

  it("lets through Ctrl, Cmd, Shift and Alt clicks and the middle button", () => {
    for (const change of [
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
      { altKey: true },
      { button: 1 },
    ]) {
      expect(decideClick(click(change))).toEqual({ intercept: false });
    }
  });

  it("lets through target=_blank, downloads and handled clicks, and clicks outside links", () => {
    expect(decideClick(click({ link: link(base.link!.href, { target: "_blank" }) }))).toEqual({
      intercept: false,
    });
    expect(decideClick(click({ link: link(base.link!.href, { download: true }) }))).toEqual({
      intercept: false,
    });
    expect(decideClick(click({ defaultPrevented: true }))).toEqual({ intercept: false });
    expect(decideClick(click({ link: null }))).toEqual({ intercept: false });
    expect(decideClick(click({ link: link(base.link!.href, { target: "_self" }) })).intercept).toBe(
      true,
    );
  });

  it("lets through another domain and non-web addresses (the browser asks itself)", () => {
    expect(decideClick(click({ link: link("https://example.com/") }))).toEqual({
      intercept: false,
    });
    expect(decideClick(click({ link: link("mailto:a@example.com") }))).toEqual({
      intercept: false,
    });
  });

  it("lets through a jump to an anchor on the same page (Przejdź do treści)", () => {
    expect(
      decideClick(click({ link: link("http://127.0.0.1:3100/curator/collections/c1#main") })),
    ).toEqual({ intercept: false });
  });
});
