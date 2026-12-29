import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PanelEvent } from "@/app/curator/events-form";

// No DOM in unit tests: the hooks are replaced by a small store that survives repeated calls of a
// component function; the effects are collected and a test runs them by hand.
const store = vi.hoisted(() => ({
  values: [] as unknown[],
  cursor: 0,
  refs: [] as { current: unknown }[],
  refCursor: 0,
  effects: [] as (() => unknown)[],
}));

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
        store.values[index] =
          typeof value === "function"
            ? (value as (old: unknown) => unknown)(store.values[index])
            : value;
      },
    ];
  },
  useRef: (initial: unknown) => {
    const index = store.refCursor++;

    store.refs[index] ??= { current: initial };

    return store.refs[index];
  },
  useEffect: (effect: () => unknown) => {
    store.effects.push(effect);
  },
  useTransition: () => [false, (action: () => void) => action()],
}));

const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => router }));

const { EventsSection } = await import("@/app/curator/events-section");

const event: PanelEvent = {
  id: "e1",
  name: "Noc Muzeów",
  description: null,
  startsAt: "2026-12-12T09:00:00.000Z",
  endsAt: "2026-12-12T17:00:00.000Z",
  scope: "all_places",
  status: "draft",
  cardCategory: "krajozbior",
  expectedAttendance: null,
  version: 1,
  placeIds: [],
};

// The slots of the state and the refs of `EventItem`, in the order of its hooks.
const PANEL = 0;
const CARD_FEEDBACK = 4;
const ANNOUNCED = 5;
const SETTLING_FROM = 6;
const HEADING = 1;
const FOCUS_AFTER = 3;
const SAVED_RESULT = 5;
const FEEDBACK = 7;
const PANELS = 8;

type AnyProps = Record<string, unknown>;
type Item = (props: AnyProps) => ReactElement;

function find(node: unknown, test: (props: AnyProps) => boolean): ReactElement<AnyProps> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, test);

      if (found !== null) {
        return found;
      }
    }

    return null;
  }

  if (typeof node !== "object" || node === null || !("props" in node)) {
    return null;
  }

  const element = node as ReactElement<AnyProps>;

  return test(element.props) ? element : find(element.props.children, test);
}

function reset() {
  store.values = [];
  store.cursor = 0;
  store.refs = [];
  store.refCursor = 0;
  store.effects = [];
}

// The element of the card of the event, as `EventsSection` renders it.
function cardElement() {
  const section = EventsSection({
    collectionId: "c1",
    collectionTitle: "Muzea",
    events: [event],
    places: [],
    announceEnabled: true,
    nowIso: "2026-12-06T10:00:00.000Z",
  });
  const card = find(section, (props) => props.event !== undefined && props.onArrived !== undefined);

  reset();

  return card!;
}

const rerender = (card: ReactElement<AnyProps>, props: AnyProps = {}) => {
  store.cursor = 0;
  store.refCursor = 0;
  store.effects = [];

  return (card.type as Item)({ ...card.props, ...props });
};

const runEffects = () => store.effects.forEach((effect) => effect());

beforeEach(() => {
  reset();
  router.refresh.mockClear();
});

describe("a card that has just appeared after saving a draft (K5-03)", () => {
  it("mounts its live region empty and puts the message in afterwards, so it is announced", () => {
    const card = cardElement();
    const onArrived = vi.fn();
    const heading = { focus: vi.fn() };
    const feedback = { scrollIntoView: vi.fn() };

    store.refs[HEADING] = { current: heading };
    store.refs[FEEDBACK] = { current: feedback };
    rerender(card, { arrival: "Zapisano szkic.", onArrived });

    // Before the effect: the region is in the card, with no text.
    expect(store.values[CARD_FEEDBACK]).toBeNull();
    expect(store.values[ANNOUNCED]).toBe(0);

    runEffects();

    expect(store.values[CARD_FEEDBACK]).toEqual({ kind: "success", message: "Zapisano szkic." });
    expect(store.values[ANNOUNCED]).toBe(1);
    expect(heading.focus).toHaveBeenCalledTimes(1);
    expect(feedback.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(onArrived).toHaveBeenCalledTimes(1);

    // The next render does not take the message again.
    rerender(card, { arrival: "Zapisano szkic.", onArrived });
    runEffects();
    expect(store.values[ANNOUNCED]).toBe(1);
    expect(onArrived).toHaveBeenCalledTimes(1);
  });

  it("takes nothing on a card that was there before", () => {
    const card = cardElement();

    rerender(card, { arrival: null, onArrived: vi.fn() });
    runEffects();

    expect(store.values[CARD_FEEDBACK]).toBeNull();
    expect(store.values[ANNOUNCED]).toBe(0);
  });
});

describe("saving an edit or the places of an event (K5-03)", () => {
  function startSave() {
    const timers: (() => void)[] = [];

    vi.stubGlobal("window", {
      setTimeout: (callback: () => void) => timers.push(callback),
      clearTimeout: vi.fn(),
    });
    store.values[PANEL] = "edit";

    const card = cardElement();

    store.values[PANEL] = "edit";

    const tree = rerender(card);
    const form = find(tree, (props) => typeof props.onSaved === "function")!;

    (form.props.onSaved as (message: string) => void)("Zmiany zapisane.");

    return { card, timers };
  }

  it("locks the card, refreshes the page and waits for the new version", () => {
    const { timers } = startSave();

    expect(store.values[SETTLING_FROM]).toBe(1);
    expect(store.refs[FOCUS_AFTER]!.current).toBe(1);
    expect(store.refs[SAVED_RESULT]!.current).toEqual({ version: 1, message: "Zmiany zapisane." });
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(timers).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it("folds the panel and says the result once the card shows the new version", () => {
    const { card } = startSave();
    const heading = { focus: vi.fn() };

    store.refs[HEADING] = { current: heading };
    store.refs[PANELS] = { current: { contains: () => true } };
    vi.stubGlobal("document", { activeElement: {} });
    rerender(card, { event: { ...event, version: 2 } });
    runEffects();

    expect(store.values[PANEL]).toBe("none");
    expect(store.values[CARD_FEEDBACK]).toEqual({ kind: "success", message: "Zmiany zapisane." });
    expect(store.values[ANNOUNCED]).toBe(1);
    // The focus was inside the panel that folds: it goes to the heading of the card, once for the
    // fold (the effect for the new version moves it there as well).
    expect(heading.focus).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("leaves the focus alone when it was not inside the panel", () => {
    const { card } = startSave();
    const heading = { focus: vi.fn() };

    store.refs[HEADING] = { current: heading };
    store.refs[FOCUS_AFTER] = { current: null };
    store.refs[PANELS] = { current: { contains: () => false } };
    vi.stubGlobal("document", { activeElement: {} });
    rerender(card, { event: { ...event, version: 2 } });
    runEffects();

    expect(store.values[PANEL]).toBe("none");
    expect(heading.focus).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("says the result and unlocks the card when the new version does not come in time", () => {
    const { card, timers } = startSave();
    const heading = { focus: vi.fn() };

    // The timer holds the refs of the render that started it: their content is set, not replaced.
    store.refs[HEADING]!.current = heading;
    store.refs[PANELS]!.current = { contains: () => true };
    vi.stubGlobal("document", { activeElement: {} });
    rerender(card);
    timers[0]!();

    expect(store.values[SETTLING_FROM]).toBeNull();
    expect(store.refs[FOCUS_AFTER]!.current).toBeNull();
    expect(store.values[PANEL]).toBe("none");
    expect(store.values[CARD_FEEDBACK]).toEqual({ kind: "success", message: "Zmiany zapisane." });
    expect(heading.focus).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});
