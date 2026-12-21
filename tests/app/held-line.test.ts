import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Bez DOM: `useSyncExternalStore` podaje wartość flagi (migawkę klienta albo serwera), a `useState`
// to mały magazyn, który przeżywa kolejne wywołania komponentu, tak jak stan w prawdziwym renderze
// (inicjalizator biegnie raz, przy zamontowaniu).
const probe = vi.hoisted(() => ({
  server: false,
  values: [] as unknown[],
  cursor: 0,
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useSyncExternalStore: (_subscribe: unknown, client: () => boolean, server: () => boolean) =>
    probe.server ? server() : client(),
  useState: (initial: unknown) => {
    const index = probe.cursor++;

    if (!(index in probe.values)) {
      probe.values[index] = typeof initial === "function" ? (initial as () => unknown)() : initial;
    }

    return [probe.values[index], () => undefined];
  },
}));

const { HeldLine } = await import("@/app/event-notice/held-line");
const { freshCardFlag } = await import("@/app/event-notice/fresh-card-flag");

const render = () => {
  probe.cursor = 0;

  return renderToStaticMarkup(
    createElement(HeldLine, {
      className: "line",
      sentence: "Masz już kartę z tego wydarzenia.",
      href: "/my/collections#karty-legendarne",
    }),
  );
};

beforeEach(() => {
  probe.server = false;
  probe.values = [];
  probe.cursor = 0;
  freshCardFlag.set(false);
});

describe("the sentence of the owner of the card in the bar (K5-01)", () => {
  it("says it with the link when the page was loaded with the card already held (R9)", () => {
    const html = render();

    expect(html).toBe(
      '<p class="line">Masz już kartę z tego wydarzenia. <a data-testid="event-held-link" href="/my/collections#karty-legendarne">Zobacz kartę</a></p>',
    );
  });

  it("stays when a visit of this session gives a card afterwards (the value of the mount is kept)", () => {
    expect(render()).toContain("Masz już kartę");

    freshCardFlag.set(true);

    expect(render()).toContain("Masz już kartę");
    expect(render()).toContain("Zobacz kartę");
  });

  it("says nothing when the bar became the bar of the owner through the visit just made (R8)", () => {
    freshCardFlag.set(true);

    expect(render()).toBe("");

    // Still nothing after the flag goes off again: the bar waits for the page to be read again,
    // when the component mounts anew.
    freshCardFlag.set(false);

    expect(render()).toBe("");
  });

  it("is rendered on the server as on a page opened anew, whatever the flag says", () => {
    freshCardFlag.set(true);
    probe.server = true;

    expect(render()).toContain("Masz już kartę z tego wydarzenia.");
  });
});
