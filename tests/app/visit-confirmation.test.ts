import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// No DOM in unit tests: `useState` and `useRef` are replaced by a small store
// that survives repeated calls of the component function.
const store = vi.hoisted(() => ({
  values: [] as unknown[],
  cursor: 0,
  refs: [] as { current: unknown }[],
  refCursor: 0,
  effects: [] as (() => void)[],
  layoutEffects: [] as (() => (() => void) | void)[],
}));

// Whether the page is being read again (`useTransition` pending): a test flips it by hand.
const transition = vi.hoisted(() => ({ pending: false }));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = store.cursor++;

    if (!(index in store.values)) {
      store.values[index] = initial;
    }

    return [
      store.values[index],
      (value: unknown) => {
        store.values[index] = value;
      },
    ];
  },
  useRef: (initial: unknown) => {
    const index = store.refCursor++;

    store.refs[index] ??= { current: initial };

    return store.refs[index];
  },
  // The effects are collected, not run: a test runs them by hand.
  useEffect: (effect: () => void) => {
    store.effects.push(effect);
  },
  // The flag that hides the stale list of collections is covered in stale-collections.test.ts.
  // The layout effects are collected too: a test runs them to see what their cleanup does.
  useLayoutEffect: (effect: () => (() => void) | void) => {
    store.layoutEffects.push(effect);
  },
  useTransition: () => [transition.pending, (action: () => void) => action()],
}));

const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => router }));
// The hook needs a React render; in these tests the page is already hydrated.
const hydration = vi.hoisted(() => ({ hydrated: true }));

vi.mock("@/app/use-hydrated", () => ({ useHydrated: () => hydration.hydrated }));

const { VisitConfirmation } = await import("@/app/places/[placeId]/visit-confirmation");
const { freshCardFlag } = await import("@/app/event-notice/fresh-card-flag");

type Node = {
  props: {
    children?: unknown;
    role?: string;
    tabIndex?: number;
    ref?: (element: { focus: () => void } | null) => void;
  };
};

beforeEach(() => {
  store.values = [];
  store.cursor = 0;
  store.refs = [];
  store.refCursor = 0;
  store.effects = [];
  store.layoutEffects = [];
  router.refresh.mockClear();
  transition.pending = false;
});

describe("VisitConfirmation after a saved visit", () => {
  it("moves the focus to the success message, which is a live status region", () => {
    store.values = [{ kind: "recorded", collections: [] }];

    const root = VisitConfirmation({ placeId: "p1", initialWanted: false }) as ReactElement<{
      children: Node[];
    }>;
    const message = (root.props.children as unknown as Node[])[0]!;
    let focused = 0;

    expect(message.props.role).toBe("status");
    expect(message.props.tabIndex).toBe(-1);
    message.props.ref?.({ focus: () => (focused += 1) });
    expect(focused).toBe(1);
    // A detached element (unmount) must not throw.
    expect(() => message.props.ref?.(null)).not.toThrow();
  });

  it("hands React the same ref function on every render, so the focus moves only once", () => {
    store.values = [{ kind: "recorded", collections: [] }];

    const refOf = () => {
      store.cursor = 0;
      store.refCursor = 0;

      const root = VisitConfirmation({ placeId: "p1", initialWanted: false }) as ReactElement<{
        children: Node[];
      }>;

      return (root.props.children as unknown as Node[])[0]!.props.ref;
    };
    const first = refOf();

    // A refresh of the page and a click on "Chcę zobaczyć" render the component again.
    expect(refOf()).toBe(first);
    expect(refOf()).toBe(first);
  });

  it("keeps the main button disabled until the page is hydrated, enabled afterwards", () => {
    store.values = [{ kind: "idle" }];
    hydration.hydrated = false;

    const before = buttonOf(VisitConfirmation({ placeId: "p1", initialWanted: false }));

    store.cursor = 0;
    store.refCursor = 0;
    hydration.hydrated = true;

    const after = buttonOf(VisitConfirmation({ placeId: "p1", initialWanted: false }));

    expect((before.props as { disabled?: boolean }).disabled).toBe(true);
    expect((after.props as { disabled?: boolean }).disabled).toBe(false);
  });

  it("keeps the focus on the button before the visit is saved", () => {
    store.values = [{ kind: "idle" }];

    const root = VisitConfirmation({ placeId: "p1", initialWanted: false }) as ReactElement<{
      children: Node[];
    }>;
    const children = root.props.children as unknown as Node[];

    // Only the success message takes the focus (tabIndex -1); the feedback paragraph has a ref
    // for scrolling but is not focusable.
    expect(children.some((child) => child?.props?.tabIndex !== undefined)).toBe(false);
  });
});

// The text and the props of the elements of the returned tree, without rendering the
// child components (their hooks are not part of what is checked here).
type Tree = { type?: unknown; props?: { children?: unknown; className?: string } };

function flatten(node: unknown): Tree[] {
  if (Array.isArray(node)) {
    return node.flatMap(flatten);
  }

  if (typeof node !== "object" || node === null) {
    return [];
  }

  return [node as Tree, ...flatten((node as Tree).props?.children)];
}

function textOf(node: unknown): string {
  if (Array.isArray(node)) {
    return node.map(textOf).join("");
  }

  if (typeof node === "string") {
    return node;
  }

  return typeof node === "object" && node !== null ? textOf((node as Tree).props?.children) : "";
}

function buttonOf(root: unknown): Tree {
  return flatten(root).find((element) => element.type === "button")!;
}

describe("VisitConfirmation texts (D-49)", () => {
  it("first person on the primary button, 'Potwierdzam wizytę'", () => {
    store.values = [{ kind: "idle" }];

    const button = buttonOf(VisitConfirmation({ placeId: "p1", initialWanted: false }));

    expect(textOf(button)).toBe("Potwierdzam wizytę");
    expect(button.props?.className).toContain("button--primary");
  });

  it("says beside the button, in the pinned bar, that the place is closed (and only then)", () => {
    store.values = [{ kind: "idle" }];

    const closed = VisitConfirmation({
      placeId: "p1",
      initialWanted: false,
      closedUntil: "2027-03-15",
    });

    expect(textOf(closed)).toContain("Zamknięte do 15 marca 2027");

    store.cursor = 0;
    store.refCursor = 0;

    expect(textOf(VisitConfirmation({ placeId: "p1", initialWanted: false }))).not.toContain(
      "Zamknięte do",
    );
  });

  it("after a visit from the past: state on top and a secondary button 'na miejscu'", () => {
    store.values = [{ kind: "idle" }];

    const root = VisitConfirmation({
      placeId: "p1",
      initialWanted: false,
      past: "Z przeszłości · 2018",
    });
    const button = buttonOf(root);

    // One marker of the visit from the past only (it lives in the box with the date).
    expect(textOf(root)).not.toContain("Wizyta z przeszłości zapisana");
    expect(textOf(button)).toBe("Potwierdzam wizytę na miejscu");
    expect(button.props?.className).toContain("button--outline");
    expect(button.props?.className).not.toContain("button--primary");
  });

  it("is not a second main button while the form of a visit from the past is open", () => {
    store.values = [{ kind: "idle" }];

    const render = () => {
      store.cursor = 0;
      store.refCursor = 0;

      return VisitConfirmation({ placeId: "p1", initialWanted: false });
    };
    const pastVisit = flatten(render()).find(
      (element) => typeof element.type === "function" && "onOpenChange" in (element.props ?? {}),
    ) as { props: { onOpenChange: (open: boolean) => void } };

    expect(buttonOf(render()).props?.className).toContain("button--primary");

    pastVisit.props.onOpenChange(true);
    expect(buttonOf(render()).props?.className).toContain("button--outline");
    expect(buttonOf(render()).props?.className).not.toContain("button--primary");

    pastVisit.props.onOpenChange(false);
    expect(buttonOf(render()).props?.className).toContain("button--primary");
  });

  it("says how close to come when the place is too far", () => {
    store.values = [{ kind: "out_of_range", distanceM: 6200 }];

    const root = VisitConfirmation({ placeId: "p1", initialWanted: false, radiusM: 150 });

    expect(textOf(root)).toContain(
      "Jesteś 6,2 km od miejsca. Wizytę potwierdzisz w promieniu 150 m od niego.",
    );
  });

  it("keeps the message about location out of the pinned bar", () => {
    store.values = [{ kind: "out_of_range", distanceM: 6200 }];

    const root = VisitConfirmation({ placeId: "p1", initialWanted: false, radiusM: 150 });
    const dock = flatten(root).find(
      (element) => (element.type as { name?: string })?.name === "PinnedAction",
    );

    expect(textOf(dock)).toBe("Sprawdź ponownie");
  });

  it("gives the radius in kilometres when it is 1000 m or more", () => {
    store.values = [{ kind: "out_of_range", distanceM: 6200 }];

    expect(
      textOf(VisitConfirmation({ placeId: "p1", initialWanted: false, radiusM: 1500 })),
    ).toContain("w promieniu 1,5 km od niego.");

    store.cursor = 0;
    store.refCursor = 0;

    expect(
      textOf(VisitConfirmation({ placeId: "p1", initialWanted: false, radiusM: 1000 })),
    ).toContain("w promieniu 1 km od niego.");
  });
});

describe("VisitConfirmation after a visit (package 2)", () => {
  const summary = [
    {
      slug: "mosty",
      title: "Mosty i zamki",
      visited: 1,
      total: 3,
      next: { id: "p2", name: "Zamek w Gniewie", km: 9.4, closedUntil: null },
    },
  ];

  it("names the place and says what is left and which place is next, with a link", () => {
    store.values = [{ kind: "recorded", collections: [] }];

    const root = VisitConfirmation({
      placeId: "p1",
      initialWanted: false,
      placeName: "Most Tczewski",
      summary,
    });
    const text = textOf(root);

    expect(text).toContain("Most Tczewski jest w Twoim albumie.");
    expect(text).toContain("Twoje kolekcje z tym miejscem");
    expect(text).toContain("Mosty i zamki");
    expect(
      flatten(root).some((node) => {
        const props = node.props as { visited?: number; total?: number };

        return props?.visited === 1 && props?.total === 3;
      }),
    ).toBe(true);
    expect(
      flatten(root).some(
        (node) => (node.props as { href?: string })?.href === "/collections/mosty",
      ),
    ).toBe(true);
    expect(text).toContain("Kolejny cel jest blisko: Zamek w Gniewie");
    expect(text).toContain("Odwiedzone · ");
    expect(
      flatten(root).some(
        (node) => (node.props as { href?: string })?.href === "/places/p2?kolekcja=mosty",
      ),
    ).toBe(true);
  });

  it("leads to the stash from the message when the visit gave a new card (E6-4, W5)", () => {
    store.values = [
      {
        kind: "recorded",
        collections: [],
        cardLines: ["Masz nową kartę: Noc Muzeów"],
        stashLink: true,
      },
    ];

    const root = VisitConfirmation({ placeId: "p1", initialWanted: false });
    const lines = flatten(root).find(
      (node) => (node.props as { id?: string })?.id === "wizyta-karty",
    );
    const link = flatten(lines).find((node) => (node.props as { href?: string })?.href);

    expect((link?.props as { href: string }).href).toBe("/my/stash");
    expect(textOf(link)).toBe("Odsłoń w skrytce");
  });

  it("says under the message which cards the visit gave, with no link when none is new (E6-3b)", () => {
    store.values = [
      {
        kind: "recorded",
        collections: [],
        cardLines: ["Masz nową kartę: Noc Muzeów", "Masz już kartę tego wydarzenia: Dni Wieżyc"],
      },
    ];

    const root = VisitConfirmation({ placeId: "p1", initialWanted: false });
    const lines = flatten(root).find(
      (node) => (node.props as { id?: string })?.id === "wizyta-karty",
    );
    const message = flatten(root).find(
      (node) => (node.props as { id?: string })?.id === "wizyta-zapisana",
    );

    expect(textOf(lines)).toBe(
      "Masz nową kartę: Noc MuzeówMasz już kartę tego wydarzenia: Dni Wieżyc",
    );
    // The lines stand inside the focused `status` region, so a screen reader reads them with it.
    expect((message?.props as { role?: string }).role).toBe("status");
    expect(flatten(message).includes(lines as never)).toBe(true);
    expect(
      flatten(lines).some((node) => (node.props as { href?: string })?.href !== undefined),
    ).toBe(false);
  });

  it("keeps two cards of events with the same name as two lines (unique keys)", () => {
    store.values = [
      {
        kind: "recorded",
        collections: [],
        cardLines: ["Masz nową kartę: Noc Muzeów", "Masz nową kartę: Noc Muzeów"],
      },
    ];

    const root = VisitConfirmation({ placeId: "p1", initialWanted: false });
    const keys = flatten(root)
      .filter((node) => (node as { key?: unknown }).key !== null)
      .map((node) => String((node as { key?: unknown }).key))
      .filter((key) => key.includes("Noc Muzeów"));

    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
  });

  it("has no card block when the visit gave no card line", () => {
    store.values = [{ kind: "recorded", collections: [], cardLines: [] }];

    const root = VisitConfirmation({ placeId: "p1", initialWanted: false });
    const message = flatten(root).find(
      (node) => (node.props as { id?: string })?.id === "wizyta-zapisana",
    );

    expect(
      flatten(root).some((node) => (node.props as { id?: string })?.id === "wizyta-karty"),
    ).toBe(false);
    expect((message?.props as { role?: string }).role).toBe("status");
  });

  describe("a visit that gave no card while an event of the collection runs (PW-1, R11)", () => {
    const noCardEvent = { eventName: "Noc Muzeów", collectionSlug: "muzea" };
    const lineOf = (root: ReactElement) =>
      flatten(root).find(
        (node) =>
          (node.props as { "data-testid"?: string })?.["data-testid"] === "visit-no-card-line",
      );

    it("says so in the status region, with a link to the places that give the card (T-25, T-26)", () => {
      store.values = [{ kind: "recorded", collections: [], cardLines: [] }];

      const root = VisitConfirmation({ placeId: "p1", initialWanted: false, noCardEvent });
      const line = lineOf(root);
      const message = flatten(root).find(
        (node) => (node.props as { id?: string })?.id === "wizyta-zapisana",
      );
      const link = flatten(line).find((node) => (node.props as { href?: string })?.href);

      expect(textOf(line)).toBe(
        "To miejsce nie daje karty z wydarzenia Noc Muzeów. Miejsca z kartą",
      );
      expect((link?.props as { href: string }).href).toBe("/collections/muzea");
      expect(textOf(link)).toBe("Miejsca z kartą");
      expect((message?.props as { role?: string }).role).toBe("status");
      expect(flatten(message).includes(line as never)).toBe(true);
    });

    it("says nothing when the visit gave a card line, when there is no such event, or before the visit", () => {
      store.values = [
        { kind: "recorded", collections: [], cardLines: ["Masz nową kartę: Noc Muzeów"] },
      ];
      expect(
        lineOf(VisitConfirmation({ placeId: "p1", initialWanted: false, noCardEvent })),
      ).toBeUndefined();

      store.values = [{ kind: "recorded", collections: [], cardLines: [] }];
      expect(lineOf(VisitConfirmation({ placeId: "p1", initialWanted: false }))).toBeUndefined();

      store.values = [{ kind: "idle" }];
      expect(
        lineOf(VisitConfirmation({ placeId: "p1", initialWanted: false, noCardEvent })),
      ).toBeUndefined();
    });
  });

  it("falls back to the progress of the answer before the page is read again", () => {
    store.values = [
      {
        kind: "recorded",
        collections: [
          {
            slug: "mosty",
            title: "Mosty i zamki",
            progress: { kind: "progress", visited: 1, total: 3 },
          },
        ],
      },
    ];

    const text = textOf(VisitConfirmation({ placeId: "p1", initialWanted: false }));

    expect(text).toContain("To miejsce jest w Twoim albumie.");
    expect(text).toContain("Mosty i zamki");
    expect(text).not.toContain("Kolejny cel");
  });

  it("keeps the progress after a reload, without the one-time message and without a mark", () => {
    store.values = [{ kind: "idle" }];

    const root = VisitConfirmation({ placeId: "p1", initialWanted: false, visited: true, summary });
    const text = textOf(root);

    expect(text).not.toContain("jest w Twoim albumie");
    expect(text).toContain("Kolejny cel jest blisko: Zamek w Gniewie");
    // The mark with the date stands above the photo or under the title (the page), only there.
    expect(text).not.toContain("Odwiedzone");
  });

  it("keeps the save button of an offered collection after the page sees it saved", () => {
    const offer = [{ ...summary[0]!, saveId: "c-mosty" }];
    const buttons = (items: typeof summary) => {
      store.cursor = 0;
      store.refCursor = 0;

      return flatten(
        VisitConfirmation({ placeId: "p1", initialWanted: false, visited: true, summary: items }),
      ).filter((node) => (node.type as { name?: string })?.name === "SaveCollectionButton");
    };
    store.values = [{ kind: "idle" }];

    expect(buttons(offer)).toHaveLength(1);
    // The refresh after the save gives the same collection without the offer: the button, with its
    // confirmation and focus, stays.
    expect(buttons(summary)).toHaveLength(1);
  });

  it("does not offer the save again when the button is mounted anew after it", () => {
    const offer = [{ ...summary[0]!, saveId: "c-mosty" }];
    const savedProp = (state: Record<string, unknown>, items: typeof summary, past: string) => {
      store.values[0] = state;
      store.cursor = 0;
      store.refCursor = 0;

      return flatten(
        VisitConfirmation({ placeId: "p1", initialWanted: false, past, summary: items }),
      )
        .filter((node) => (node.type as { name?: string })?.name === "SaveCollectionButton")
        .map((node) => (node.props as { initialSaved?: boolean }).initialSaved);
    };
    const past = "Z przeszłości · 2018";

    // A visit from the past: the collection is offered.
    expect(savedProp({ kind: "idle" }, offer, past)).toEqual([false]);
    // Saved, then confirmed on site: another branch of the layout, so a new button.
    expect(savedProp({ kind: "recorded", collections: [] }, summary, past)).toEqual([true]);
  });

  it("shows nothing but the box for a visited place with nothing to continue", () => {
    store.values = [{ kind: "idle" }];

    expect(textOf(VisitConfirmation({ placeId: "p1", initialWanted: false, visited: true }))).toBe(
      "",
    );
  });

  it("does not take the place of the phone menu once the place is visited", () => {
    const pinned = (props: { visited: boolean }, state: Record<string, unknown>) => {
      store.values = [state];
      store.cursor = 0;
      store.refCursor = 0;

      return flatten(VisitConfirmation({ placeId: "p1", initialWanted: false, ...props })).some(
        (element) => (element.type as { name?: string })?.name === "PinnedAction",
      );
    };

    expect(pinned({ visited: false }, { kind: "idle" })).toBe(true);
    expect(pinned({ visited: true }, { kind: "idle" })).toBe(false);
    expect(pinned({ visited: false }, { kind: "recorded", collections: [] })).toBe(false);
  });

  it("dates the visit with today in Poland until the page is read again", () => {
    vi.useFakeTimers({ now: new Date("2026-11-30T23:30:00Z") });
    store.values = [{ kind: "recorded", collections: [] }];

    const text = textOf(VisitConfirmation({ placeId: "p1", initialWanted: false }));

    vi.useRealTimers();
    expect(text).toContain("Odwiedzone · 1\u00a0grudnia 2026");
  });

  it("keeps 'Chcę zobaczyć' only for a visited place that is still on the list", () => {
    store.values = [{ kind: "idle" }];

    const flat = (wanted: boolean | null, past: string | null) =>
      flatten(
        VisitConfirmation({ placeId: "p1", initialWanted: wanted, past, visited: false }),
      ).some((node) => (node.type as { name?: string })?.name === "WantToSeeButton");

    expect(flat(false, null)).toBe(true);
    expect(flat(false, "Z przeszłości · 2018")).toBe(false);
    expect(flat(true, "Z przeszłości · 2018")).toBe(true);
  });

  it("keeps the button after a removal, when the page read again says the place is not listed", () => {
    const flat = (wanted: boolean) => {
      store.cursor = 0;
      store.refCursor = 0;

      return flatten(
        VisitConfirmation({ placeId: "p1", initialWanted: wanted, past: "Z przeszłości · 2018" }),
      ).some((node) => (node.type as { name?: string })?.name === "WantToSeeButton");
    };

    expect(flat(true)).toBe(true);
    expect(flat(false)).toBe(true);
  });

  it("keeps the button when the list cannot be read again after a change", () => {
    const flat = (wanted: boolean | null) => {
      store.cursor = 0;
      store.refCursor = 0;

      return flatten(VisitConfirmation({ placeId: "p1", initialWanted: wanted })).some(
        (node) => (node.type as { name?: string })?.name === "WantToSeeButton",
      );
    };

    expect(flat(false)).toBe(true);
    expect(flat(null)).toBe(true);
  });

  it("drops an old refusal of the location when a visit from the past appears", () => {
    store.values = [{ kind: "problem", problem: "denied" }, null];

    const props = { placeId: "p1", initialWanted: false, past: "Z przeszłości · 2018" };

    // React renders again at once after a state change during the render.
    VisitConfirmation(props);
    store.cursor = 0;
    store.refCursor = 0;

    const root = VisitConfirmation(props);

    expect(textOf(root)).not.toContain("Nie mamy dostępu do lokalizacji");
    expect(textOf(buttonOf(root))).toBe("Potwierdzam wizytę na miejscu");
  });

  it("does not drop the message of a visit that was just recorded", () => {
    store.values = [{ kind: "recorded", collections: [] }, null];

    const root = VisitConfirmation({ placeId: "p1", initialWanted: false, past: "x" });

    expect(textOf(root)).toContain("jest w Twoim albumie");
  });
});

describe("VisitConfirmation scrolls the result into view (the button is in the pinned bar)", () => {
  function scrolls(kind: Record<string, unknown>, reduced: boolean) {
    store.values = [kind];
    vi.stubGlobal("window", { matchMedia: () => ({ matches: reduced }) });

    const calls: unknown[] = [];

    VisitConfirmation({ placeId: "p1", initialWanted: false });
    store.refs[1]!.current = { scrollIntoView: (options: unknown) => calls.push(options) };
    store.effects.forEach((effect) => effect());
    vi.unstubAllGlobals();

    return calls;
  }

  it.each([
    { kind: "out_of_range", distanceM: 900 },
    { kind: "inaccurate", accuracyM: 500 },
    { kind: "problem", problem: "denied" },
    { kind: "failed", message: "Brak połączenia.", canRetry: true },
  ])("after the state $kind", (state) => {
    expect(scrolls(state, false)).toEqual([{ block: "nearest", behavior: "smooth" }]);
  });

  it("does not animate when the person limits motion", () => {
    expect(scrolls({ kind: "out_of_range", distanceM: 900 }, true)).toEqual([
      { block: "nearest", behavior: "auto" },
    ]);
  });

  it.each([{ kind: "idle" }, { kind: "locating" }, { kind: "sending" }])(
    "does not scroll in the state $kind",
    (state) => {
      expect(scrolls(state, false)).toEqual([]);
    },
  );
});

describe("VisitConfirmation opened from the start page (check at once)", () => {
  function open(props: { checkNow?: boolean; visited?: boolean }, hydrated = true) {
    const replace = vi.fn();

    hydration.hydrated = hydrated;
    vi.stubGlobal("window", {
      location: { href: "https://krajozbior.test/places/p1?kolekcja=a&sprawdz=1" },
      history: { state: { keep: true }, replaceState: replace },
    });
    VisitConfirmation({ placeId: "p1", initialWanted: false, ...props });
    store.effects.forEach((effect) => effect());
    hydration.hydrated = true;
    vi.unstubAllGlobals();

    return replace;
  }

  it("starts the check once and drops the order from the address, keeping the collection", () => {
    const replace = open({ checkNow: true });

    expect(replace).toHaveBeenCalledTimes(1);
    // The state of the router stays: with `null` its next refresh scrolls the page to the top.
    expect(replace.mock.calls[0]![0]).toEqual({ keep: true });
    expect(String(replace.mock.calls[0]![2])).toBe("https://krajozbior.test/places/p1?kolekcja=a");
    // The browser of the test has no geolocation: the same message as after a tap on the button.
    expect(store.values[0]).toEqual({ kind: "problem", problem: "unsupported" });
  });

  it("drops the order again when the refreshed page brings it back, without a second check", () => {
    open({ checkNow: true });

    // The next render of the same component: the refresh of the router wrote `sprawdz=1` again.
    store.cursor = 0;
    store.refCursor = 0;
    store.effects = [];
    store.values[0] = { kind: "idle" };

    const replace = open({ checkNow: true });

    expect(replace).toHaveBeenCalledTimes(1);
    expect(String(replace.mock.calls[0]![2])).toBe("https://krajozbior.test/places/p1?kolekcja=a");
    expect(store.values[0]).toEqual({ kind: "idle" });
  });

  it("waits until the button is alive", () => {
    expect(open({ checkNow: true }, false)).not.toHaveBeenCalled();
    expect(store.values[0]).toEqual({ kind: "idle" });
  });

  it.each([{ checkNow: false }, { checkNow: true, visited: true }, {}])(
    "does nothing for %o",
    (props) => {
      expect(open(props)).not.toHaveBeenCalled();
      expect(store.values[0]).toEqual({ kind: "idle" });
    },
  );
});

describe("the flag 'this visit gave a card' (K5-01)", () => {
  // A visit on the spot: the button's check runs from the effect of `checkNow`, the browser gives a
  // position and the server answers with `answer`.
  async function visitWith(answer: object) {
    const set = vi.spyOn(freshCardFlag, "set");

    hydration.hydrated = true;
    vi.stubGlobal("window", {
      location: { href: "https://krajozbior.test/places/p1?sprawdz=1" },
      history: { state: null, replaceState: vi.fn() },
    });
    vi.stubGlobal("navigator", {
      geolocation: {
        getCurrentPosition: (done: (position: object) => void) =>
          done({ coords: { latitude: 54, longitude: 18, accuracy: 10 } }),
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ status: 201, json: async () => answer })),
    );

    VisitConfirmation({ placeId: "p1", initialWanted: false, checkNow: true });
    store.effects.forEach((effect) => effect());
    // The position, the request and the answer are promises: let them all settle.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    vi.unstubAllGlobals();

    return set;
  }

  const recorded = {
    result: "recorded",
    collections: [],
    cardsAlreadyHeld: [],
    cardsWithheld: null,
  };

  it("is set before the page is read again when the visit gave a new card", async () => {
    const set = await visitWith({ ...recorded, cards: [{ id: "c1", eventName: "Noc Muzeów" }] });

    expect(set).toHaveBeenCalledWith(true);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(set.mock.invocationCallOrder[0]!).toBeLessThan(
      router.refresh.mock.invocationCallOrder[0]!,
    );
    set.mockRestore();
  });

  it("is not set when the visit gave no card, even if one was already held", async () => {
    const set = await visitWith({
      ...recorded,
      cards: [],
      cardsAlreadyHeld: [{ eventName: "Noc Muzeów" }],
    });

    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(set).not.toHaveBeenCalled();
    set.mockRestore();
  });

  it("goes off as soon as the page has been read again, so a client navigation starts without it (R9)", () => {
    const set = vi.spyOn(freshCardFlag, "set");
    const renderWith = (pending: boolean) => {
      transition.pending = pending;
      store.cursor = 0;
      store.refCursor = 0;
      store.effects = [];
      VisitConfirmation({ placeId: "p1", initialWanted: false });
      store.effects.forEach((effect) => effect());
    };

    renderWith(false);
    renderWith(true);
    expect(set).not.toHaveBeenCalled();
    renderWith(false);
    expect(set).toHaveBeenCalledWith(false);
    set.mockRestore();
  });

  it("goes off when the component leaves the page (the next place starts without it)", () => {
    const set = vi.spyOn(freshCardFlag, "set");

    VisitConfirmation({ placeId: "p1", initialWanted: false });

    const cleanups = store.layoutEffects.map((effect) => effect());

    cleanups.forEach((cleanup) => (typeof cleanup === "function" ? cleanup() : undefined));
    expect(set).toHaveBeenCalledWith(false);
    set.mockRestore();
  });
});
