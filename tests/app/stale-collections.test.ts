import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { createPageFlag } from "@/app/page-flag";
import { HiddenWhileRefreshing, visitRefreshing } from "@/app/places/[placeId]/stale-collections";

// Bez DOM `useSyncExternalStore` jest zastąpiony odczytem: zapamiętuje subskrypcję i podaje
// bieżącą wartość (migawkę klienta) albo wartość z serwera.
const probe = vi.hoisted(() => ({
  server: true,
  subscribe: null as null | ((listener: () => void) => () => void),
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useSyncExternalStore: (
    subscribe: (listener: () => void) => () => void,
    client: () => boolean,
    server: () => boolean,
  ) => {
    probe.subscribe = subscribe;

    return probe.server ? server() : client();
  },
}));

describe("flaga strony", () => {
  it("na serwerze jest wyłączona, także gdy ustawiono ją wcześniej", () => {
    const flag = createPageFlag();
    flag.set(true);
    probe.server = true;

    expect(renderToStaticMarkup(createElement(() => String(flag.use())))).toBe("false");
  });

  it("w przeglądarce podaje ustawioną wartość", () => {
    const flag = createPageFlag();
    probe.server = false;

    expect(renderToStaticMarkup(createElement(() => String(flag.use())))).toBe("false");
    flag.set(true);
    expect(renderToStaticMarkup(createElement(() => String(flag.use())))).toBe("true");
  });

  it("powiadamia o zmianie tylko wtedy, gdy wartość się zmienia, i przestaje po odpięciu", () => {
    const flag = createPageFlag();
    const listener = vi.fn();

    renderToStaticMarkup(createElement(() => String(flag.use())));
    const unsubscribe = probe.subscribe?.(listener) ?? (() => undefined);

    flag.set(true);
    flag.set(true);
    flag.set(false);
    unsubscribe();
    flag.set(true);

    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe("lista kolekcji do końca odświeżenia wizyty", () => {
  const render = () =>
    renderToStaticMarkup(
      // Pliki testów nie mają JSX; typ komponentu wymaga `children` jako właściwości.
      // eslint-disable-next-line react/no-children-prop
      createElement(HiddenWhileRefreshing, {
        className: "grupa",
        children: "Kolekcje z tym miejscem",
      }),
    );

  it("jest widoczna, gdy nic się nie odświeża", () => {
    probe.server = false;
    visitRefreshing.set(false);

    expect(render()).toBe('<div class="grupa">Kolekcje z tym miejscem</div>');
  });

  it("jest ukryta (hidden), gdy po zapisanej wizycie strona się odświeża", () => {
    probe.server = false;
    visitRefreshing.set(true);

    expect(render()).toBe('<div class="grupa" hidden="">Kolekcje z tym miejscem</div>');
    visitRefreshing.set(false);
  });
});
